import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import {
  checkFeatPrerequisites,
  type ActorPrerequisiteState,
  type BaseClassFeatureUnlock,
} from "../../module/engine/prerequisite-dag";
import {
  PF1_RULE_ELEMENT_KEYS,
  type PF1RuleElementKey,
  type PF1RuleElementSource,
} from "../../module/engine/types";
import { validateRuleElement } from "../../module/rules/index";
import {
  COMPILED_PACK_FILENAMES,
  CompiledRuleIndex,
  createCompiledRuleIndex,
  getAllCompiledFeatPrereqs,
  getCompiledArchetype,
  getCompiledArchetypesForClass,
  getCompiledFeatPrereq,
  getCompiledItemEntry,
  getCompiledItemRules,
  getCompiledRacialTraitsForRace,
  getCompiledSpellEffectLink,
  getCompiledTraitRules,
  getEitrOverrides,
  loadCompiledRuleIndex,
  loadCompiledRuleIndexFromBaseUrl,
  resetDefaultCompiledRuleIndex,
  setDefaultCompiledRuleIndex,
  toFeatDefinition,
  type CompiledArchetypeRulesPack,
  type CompiledClassAbilitiesPack,
  type CompiledCompanionsRhdUePack,
  type CompiledEitrOverridesManifest,
  type CompiledEquipmentCatalogPack,
  type CompiledFeatsPrereqsPack,
  type CompiledItemRulesPack,
  type CompiledMonsterCatalogPack,
  type CompiledMythicTechPack,
  type CompiledOverridesManifest,
  type CompiledRacesCatalogPack,
  type CompiledRuleIndexBundle,
  type CompiledSpellEffectLinksPack,
  type CompiledTraitRulesPack,
  type CuratedConsumablesPack,
  type CuratedSpellBuffsPack,
  type FetchLike,
} from "../../module/rules/compiled-index";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs", "next-overrides");
const REPORT_PATH = path.join(REPO_ROOT, "out", "compiler_coverage_report.json");

const RULE_KEY_SET = new Set<string>(PF1_RULE_ELEMENT_KEYS);

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

function collectRuleElements(node: unknown, out: PF1RuleElementSource[]): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      collectRuleElements(node[i], out);
    }
    return;
  }
  if (node && typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if (typeof rec.key === "string" && RULE_KEY_SET.has(rec.key as PF1RuleElementKey)) {
      out.push(rec as unknown as PF1RuleElementSource);
    }
    for (const val of Object.values(rec)) {
      collectRuleElements(val, out);
    }
  }
}

function collectDanglingPf1Refs(node: unknown, currentPath: string, out: string[]): void {
  if (typeof node === "string") {
    if (node.includes("Compendium.pf1.")) {
      out.push(`${currentPath}: ${node}`);
    }
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      collectDanglingPf1Refs(node[i], `${currentPath}[${i}]`, out);
    }
    return;
  }
  if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      collectDanglingPf1Refs(v, `${currentPath}.${k}`, out);
    }
  }
}

describe("PF1e-Next Automated Compendium Compiler & Compiled Rule Index", () => {
  let featsPack: CompiledFeatsPrereqsPack;
  let spellsPack: CompiledSpellEffectLinksPack;
  let itemsPack: CompiledItemRulesPack;
  let traitsPack: CompiledTraitRulesPack;
  let archetypesPack: CompiledArchetypeRulesPack;
  let classAbilitiesPack: CompiledClassAbilitiesPack;
  let equipmentCatalogPack: CompiledEquipmentCatalogPack;
  let curatedConsumablesPack: CuratedConsumablesPack;
  let curatedSpellBuffsPack: CuratedSpellBuffsPack;
  let monsterCatalogPack: CompiledMonsterCatalogPack;
  let racesCatalogPack: CompiledRacesCatalogPack;
  let mythicTechPack: CompiledMythicTechPack;
  let companionsRhdUePack: CompiledCompanionsRhdUePack;
  let eitrPack: CompiledEitrOverridesManifest;
  let manifest: CompiledOverridesManifest;
  let coverageReport: Record<string, any>;
  let bundle: CompiledRuleIndexBundle;
  let index: CompiledRuleIndex;

  beforeAll(() => {
    featsPack = readJson<CompiledFeatsPrereqsPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.featsPrereqs),
    );
    spellsPack = readJson<CompiledSpellEffectLinksPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.spellEffectLinks),
    );
    itemsPack = readJson<CompiledItemRulesPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.itemRules),
    );
    traitsPack = readJson<CompiledTraitRulesPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.traitRules),
    );
    archetypesPack = readJson<CompiledArchetypeRulesPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.archetypeRules),
    );
    classAbilitiesPack = readJson<CompiledClassAbilitiesPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.classAbilities),
    );
    equipmentCatalogPack = readJson<CompiledEquipmentCatalogPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.equipmentCatalog),
    );
    curatedConsumablesPack = readJson<CuratedConsumablesPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.curatedConsumables),
    );
    curatedSpellBuffsPack = readJson<CuratedSpellBuffsPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.curatedSpellBuffs),
    );
    monsterCatalogPack = readJson<CompiledMonsterCatalogPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.monsterCatalog),
    );
    racesCatalogPack = readJson<CompiledRacesCatalogPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.racesCatalog),
    );
    mythicTechPack = readJson<CompiledMythicTechPack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.mythicTech),
    );
    companionsRhdUePack = readJson<CompiledCompanionsRhdUePack>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.companionsRhdUe),
    );
    eitrPack = readJson<CompiledEitrOverridesManifest>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.eitrOverrides),
    );
    manifest = readJson<CompiledOverridesManifest>(
      path.join(OVERRIDES_DIR, COMPILED_PACK_FILENAMES.manifest),
    );
    coverageReport = readJson<Record<string, any>>(REPORT_PATH);

    bundle = {
      featsPrereqs: featsPack,
      spellEffectLinks: spellsPack,
      itemRules: itemsPack,
      traitRules: traitsPack,
      archetypeRules: archetypesPack,
      classAbilities: classAbilitiesPack,
      equipmentCatalog: equipmentCatalogPack,
      curatedConsumables: curatedConsumablesPack,
      curatedSpellBuffs: curatedSpellBuffsPack,
      monsterCatalog: monsterCatalogPack,
      racesCatalog: racesCatalogPack,
      mythicTech: mythicTechPack,
      companionsRhdUe: companionsRhdUePack,
      eitrOverrides: eitrPack,
      manifest,
    };
    index = createCompiledRuleIndex(bundle);
    setDefaultCompiledRuleIndex(index);
  });

  it("validates EVERY emitted Rule Element across all compiled packs with 0 invalid rules", () => {
    const packEntries: Array<[string, unknown]> = [
      [COMPILED_PACK_FILENAMES.featsPrereqs, featsPack],
      [COMPILED_PACK_FILENAMES.spellEffectLinks, spellsPack],
      [COMPILED_PACK_FILENAMES.itemRules, itemsPack],
      [COMPILED_PACK_FILENAMES.traitRules, traitsPack],
      [COMPILED_PACK_FILENAMES.archetypeRules, archetypesPack],
      [COMPILED_PACK_FILENAMES.classAbilities, classAbilitiesPack],
      [COMPILED_PACK_FILENAMES.equipmentCatalog, equipmentCatalogPack],
      [COMPILED_PACK_FILENAMES.curatedConsumables, curatedConsumablesPack],
      [COMPILED_PACK_FILENAMES.curatedSpellBuffs, curatedSpellBuffsPack],
      [COMPILED_PACK_FILENAMES.monsterCatalog, monsterCatalogPack],
      [COMPILED_PACK_FILENAMES.racesCatalog, racesCatalogPack],
      [COMPILED_PACK_FILENAMES.mythicTech, mythicTechPack],
      [COMPILED_PACK_FILENAMES.companionsRhdUe, companionsRhdUePack],
      [COMPILED_PACK_FILENAMES.eitrOverrides, eitrPack],
    ];

    let totalValidated = 0;
    const failures: string[] = [];

    for (const [packName, data] of packEntries) {
      const rules: PF1RuleElementSource[] = [];
      collectRuleElements(data, rules);
      for (let i = 0; i < rules.length; i += 1) {
        const rule = rules[i]!;
        totalValidated += 1;
        const res = validateRuleElement(rule);
        if (!res.valid) {
          failures.push(
            `${packName}[${i}] (${rule.key} / ${rule.sourceTag ?? rule.label ?? "?"}): ${res.errors.join("; ")}`,
          );
          if (failures.length >= 25) break;
        }
      }
      if (failures.length >= 25) break;
    }

    expect(failures).toEqual([]);
    expect(totalValidated).toBeGreaterThanOrEqual(10000);
    expect(manifest.counts.invalidRuleElements).toBe(0);
    expect(manifest.counts.totalValidatedRuleElements).toBe(totalValidated);
    expect(coverageReport.validationGate.invalidRuleElements).toBe(0);
    expect(coverageReport.validationGate.totalRuleElementsValidated).toBe(totalValidated);
  });

  it("contains zero dangling unrewritten Compendium.pf1. references and honest provenance", () => {
    const allPacks: Record<string, unknown> = {
      featsPack,
      spellsPack,
      itemsPack,
      traitsPack,
      archetypesPack,
      classAbilitiesPack,
      equipmentCatalogPack,
      curatedConsumablesPack,
      curatedSpellBuffsPack,
      monsterCatalogPack,
      racesCatalogPack,
      mythicTechPack,
      companionsRhdUePack,
      eitrPack,
      manifest,
    };
    const dangling: string[] = [];
    collectDanglingPf1Refs(allPacks, "root", dangling);

    expect(dangling).toEqual([]);
    expect(featsPack.original_book_verified).toBe(false);
    expect(spellsPack.original_book_verified).toBe(false);
    expect(itemsPack.original_book_verified).toBe(false);
    expect(traitsPack.original_book_verified).toBe(false);
    expect(archetypesPack.original_book_verified).toBe(false);
    expect(classAbilitiesPack.original_book_verified).toBe(false);
    expect(equipmentCatalogPack.original_book_verified).toBe(false);
    expect(curatedConsumablesPack.original_book_verified).toBe(false);
    expect(curatedSpellBuffsPack.original_book_verified).toBe(false);
    expect(monsterCatalogPack.original_book_verified).toBe(false);
    expect(racesCatalogPack.original_book_verified).toBe(false);
    expect(mythicTechPack.original_book_verified).toBe(false);
    expect(companionsRhdUePack.original_book_verified).toBe(false);
    expect(eitrPack.original_book_verified).toBe(false);
    expect(manifest.original_book_verified).toBe(false);
    expect(coverageReport.original_book_verified).toBe(false);
    expect(index.getStats().original_book_verified).toBe(false);
  });

  it("compiles >= 2,900 feat prerequisite DAG nodes with generalized rule-shapes and EitR statuses", () => {
    expect(featsPack.totalCount).toBeGreaterThanOrEqual(2900);
    expect(featsPack.base1ppCount).toBeGreaterThanOrEqual(2900);
    expect(getAllCompiledFeatPrereqs().length).toBe(featsPack.totalCount);

    // Every EitR status category is represented
    const statuses = new Set(featsPack.feats.map((f) => f.eitrStatus));
    expect(statuses.has("retained")).toBe(true);
    expect(statuses.has("removed")).toBe(true);
    expect(statuses.has("consolidated")).toBe(true);
    expect(statuses.has("altered")).toBe(true);
    expect(statuses.has("new")).toBe(true);

    // Shape 1: Class-level prerequisite (Greater Weapon Focus -> Fighter 8)
    const gwf = getCompiledFeatPrereq("Greater Weapon Focus");
    expect(gwf).toBeDefined();
    expect(gwf?.featId).toBe("feat:greater_weapon_focus");
    expect(gwf?.eitrWeaponGroupUpgrade).toBe(true);
    expect(gwf?.prerequisites).toContainEqual({
      kind: "class-level",
      classTag: "fighter",
      minLevel: 8,
    });

    const gwfDef = toFeatDefinition(gwf!);
    const fighter7: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 7,
      bab: 7,
      alignment: "N",
      abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      classLevels: { fighter: 7 },
      skillRanks: {},
      ownedFeats: ["feat:weapon_focus"],
    };
    expect(checkFeatPrerequisites(gwfDef, fighter7).legal).toBe(false);
    expect(
      checkFeatPrerequisites(gwfDef, { ...fighter7, characterLevel: 8, bab: 8, classLevels: { fighter: 8 } }).legal,
    ).toBe(true);
    // Brawler Fighter-level equivalence
    expect(
      checkFeatPrerequisites(gwfDef, { ...fighter7, characterLevel: 8, bab: 8, classLevels: { brawler: 8 } }).legal,
    ).toBe(true);

    // Shape 1 Disjunctive OR: Chokehold (BAB +6 OR Monk level 5)
    const chokehold = getCompiledFeatPrereq("feat:chokehold");
    expect(chokehold).toBeDefined();
    const monk5State: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 5,
      bab: 3,
      alignment: "LN",
      abilities: { str: 14, dex: 16, con: 14, int: 10, wis: 14, cha: 10 },
      classLevels: { monk: 5 },
      skillRanks: {},
      ownedFeats: ["feat:improved_unarmed_strike", "feat:improved_grapple"],
    };
    expect(checkFeatPrerequisites(toFeatDefinition(chokehold!), monk5State).legal).toBe(true);

    // Shape 3: Spell-level casting (Major Spell Expertise -> 9th-level spells, excluding Alchemist extracts)
    const mse = getCompiledFeatPrereq("Major Spell Expertise");
    expect(mse).toBeDefined();
    expect(mse?.prerequisites).toContainEqual({
      kind: "spell-level",
      minSpellLevel: 9,
      tradition: "any",
    });
    const alchemistState: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 17,
      bab: 12,
      alignment: "N",
      abilities: { str: 10, dex: 14, con: 14, int: 20, wis: 12, cha: 10 },
      classLevels: { alchemist: 17 },
      skillRanks: {},
      ownedFeats: ["feat:minor_spell_expertise"],
      maxSpellLevelByTradition: {}, // Alchemist extracts are NOT spells (Paizo FAQ 2013)
    };
    expect(checkFeatPrerequisites(toFeatDefinition(mse!), alchemistState).legal).toBe(false);
    expect(
      checkFeatPrerequisites(toFeatDefinition(mse!), {
        ...alchemistState,
        classLevels: { wizard: 17 },
        maxSpellLevelByTradition: { arcane: 9 },
      }).legal,
    ).toBe(true);

    // EitR filtering
    const eitrFeats = getAllCompiledFeatPrereqs({ rulesetVariant: "eitr_2021" });
    expect(eitrFeats.some((f) => f.featId === "feat:power_attack")).toBe(false);
    expect(eitrFeats.some((f) => f.featId === "feat:deft_maneuvers")).toBe(true);
    const paizo1ppFeats = getAllCompiledFeatPrereqs({ rulesetVariant: "paizo_1pp" });
    expect(paizo1ppFeats.some((f) => f.featId === "feat:power_attack")).toBe(true);
    expect(paizo1ppFeats.some((f) => f.featId === "feat:deft_maneuvers")).toBe(false);
  });

  it("raises spell-effect automation from 6.1% baseline to >= 75% with RAW guards and Shadow Magic", () => {
    const spCov = coverageReport.domains.spellEffectLinks;
    expect(spCov.baselineCoveragePct).toBeCloseTo(6.11, 1);
    expect(spellsPack.applicableCoveragePct).toBeGreaterThanOrEqual(75);
    expect(spellsPack.allCoreSpellsCoveragePct).toBeGreaterThanOrEqual(75);
    expect(spCov.applicableCoveragePct).toBeGreaterThanOrEqual(75);
    expect(spellsPack.compiledCount).toBeGreaterThanOrEqual(2270);

    // Canonical pf1-next.buffs UUID links
    const coreBuffLinked = spellsPack.spells.filter((s) =>
      s.effectLink.effectUuid?.startsWith("Compendium.pf1-next.buffs.Item."),
    );
    expect(coreBuffLinked.length).toBeGreaterThanOrEqual(60);

    // Personal-range guard on Shield & Mirror Image
    const shield = getCompiledSpellEffectLink("Shield");
    expect(shield).toBeDefined();
    expect(shield?.effectLink.personalRangeGuard).toBe(true);
    expect(shield?.effectLink.targetScope).toBe("self");

    const mirrorImage = getCompiledSpellEffectLink("spell:mirror_image");
    expect(mirrorImage).toBeDefined();
    expect(mirrorImage?.effectLink.personalRangeGuard).toBe(true);

    // Shadow Magic reality scaling
    const shadowConj = getCompiledSpellEffectLink("Shadow Conjuration");
    expect(shadowConj?.effectLink.shadowMagic).toEqual({
      spellKey: "shadow_conjuration",
      baseReality: 0.2,
      allowSolidShadows: true,
    });
    const shades = getCompiledSpellEffectLink("Shades");
    expect(shades?.effectLink.shadowMagic).toEqual({
      spellKey: "shades",
      baseReality: 0.8,
      allowSolidShadows: true,
    });

    // PolymorphForm spell
    const formDragon = getCompiledSpellEffectLink("Form of the Dragon III");
    expect(formDragon).toBeDefined();
    const polyRule = formDragon?.effectLink.inlineEffect?.rules.find((r) => r.key === "PolymorphForm");
    expect(polyRule).toBeDefined();
    if (polyRule && polyRule.key === "PolymorphForm") {
      expect(polyRule.meldGearPolicy).toBe("meld-all-non-constant");
      expect(polyRule.suppressNonPolymorphSizeSpells).toBe(true);
    }

    // Legacy Compendium.pf1.spells.* lookup transparently resolves to pf1-next entry
    const legacyUuid = shield!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1.");
    expect(getCompiledSpellEffectLink(legacyUuid)?.spellId).toBe(shield?.spellId);
  });

  it("lifts primary text-only backlog automation to >= 54% with RAW bonus types and defenses", () => {
    const itCov = coverageReport.domains.itemsFeatsBuffs;
    expect(itemsPack.primaryProseOnlyAutomationPct).toBeGreaterThanOrEqual(54);
    expect(itemsPack.overallAutomationPct).toBeGreaterThanOrEqual(54);
    expect(itCov.primaryProseOnlyAutomationPct).toBeGreaterThanOrEqual(54);

    // Barkskin upgrades enh on nac -> naturalArmorEnhancement
    const barkskinRules = getCompiledItemRules("buff:barkskin");
    expect(barkskinRules.length).toBeGreaterThan(0);
    expect(
      barkskinRules.some((r) => r.key === "FlatModifier" && r.bonusType === "naturalArmorEnhancement"),
    ).toBe(true);

    // Ring of Acid Resistance, Minor lowers structured eres -> ResistanceDR
    const ringAcidRules = getCompiledItemRules("Ring of Acid Resistance, Minor");
    expect(
      ringAcidRules.some(
        (r) =>
          r.key === "ResistanceDR"
          && r.kind === "energy-resistance"
          && r.value === 10
          && r.energyTypes?.includes("acid"),
      ),
    ).toBe(true);

    // Power Attack & Weapon Focus curated templates
    const paRules = getCompiledItemRules("Power Attack");
    expect(paRules.some((r) => r.key === "RollOption" && r.option === "self:mode:power-attack")).toBe(true);
    const wfEntry = getCompiledItemEntry("Weapon Focus");
    expect(wfEntry?.rules.some((r) => r.key === "ChoiceSet" && r.eitrGroupUpgrade === true)).toBe(true);
  });

  it("compiles structured traits and alternate racial traits cleanly", () => {
    expect(traitsPack.compiledTraitsCount).toBeGreaterThanOrEqual(1400);
    expect(traitsPack.compiledRacialTraitsCount).toBeGreaterThanOrEqual(1000);

    const reactionaryRules = getCompiledTraitRules("Reactionary");
    expect(
      reactionaryRules.some(
        (r) => r.key === "FlatModifier" && r.selector === "init" && r.value === 2 && r.bonusType === "trait",
      ),
    ).toBe(true);

    const magicalLineageRules = getCompiledTraitRules("Magical Lineage");
    expect(
      magicalLineageRules.some((r) => r.key === "MetamagicModifier" && r.slotLevelAdjust === -1),
    ).toBe(true);

    const dwarfRacial = getCompiledRacialTraitsForRace("dwarf");
    expect(dwarfRacial.length).toBeGreaterThan(0);
  });

  it("compiles >= 40 IR archetypes including Cave Druid L6 wild shape delay and enforces Natural Spell gate", () => {
    expect(archetypesPack.totalCount).toBeGreaterThanOrEqual(40);
    expect(archetypesPack.totalCount).toBe(183);

    const druidArchs = getCompiledArchetypesForClass("druid");
    const caveDruid = druidArchs.find((a) => a.archetypeId === "archetype:druid:cave-druid");
    expect(caveDruid).toBeDefined();
    expect(caveDruid?.rule.alters).toContainEqual({
      featureTag: "class_feature:druid:wild_shape",
      delayToLevel: 6,
    });
    // wild_empathy is altered, NOT delayed to L6
    const wildEmpathyAlt = caveDruid?.rule.alters.find(
      (a) => a.featureTag === "class_feature:druid:wild_empathy",
    );
    expect(wildEmpathyAlt).toBeDefined();
    expect(wildEmpathyAlt?.delayToLevel).toBeUndefined();

    // Beastmorph alters mutagen without falsely delaying L1 Mutagen
    const beastmorph = getCompiledArchetype("archetype:alchemist:beastmorph");
    expect(beastmorph).toBeDefined();
    expect(
      beastmorph?.rule.alters.find((a) => a.featureTag === "class_feature:alchemist:mutagen")?.delayToLevel,
    ).toBeUndefined();

    // End-to-end integration: Cave Druid L5 CANNOT take Natural Spell; Cave Druid L6 CAN!
    const natSpell = getCompiledFeatPrereq("Natural Spell");
    expect(natSpell).toBeDefined();
    const druidBaseFeatures: BaseClassFeatureUnlock[] = [
      { classTag: "druid", featureTag: "class_feature:druid:wild_shape", unlockLevel: 4 },
      { classTag: "druid", featureTag: "class_feature:druid:woodland_stride", unlockLevel: 2 },
    ];
    const caveL5: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 5,
      bab: 3,
      alignment: "N",
      abilities: { str: 12, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
      classLevels: { druid: 5 },
      skillRanks: {},
      ownedFeats: [],
      baseClassFeatures: druidBaseFeatures,
      archetypes: [caveDruid!.rule],
    };
    expect(checkFeatPrerequisites(toFeatDefinition(natSpell!), caveL5).legal).toBe(false);
    expect(
      checkFeatPrerequisites(toFeatDefinition(natSpell!), {
        ...caveL5,
        characterLevel: 6,
        bab: 4,
        classLevels: { druid: 6 },
      }).legal,
    ).toBe(true);

    // Unchained Monk compatibility filtering
    const uMonkArchs = getCompiledArchetypesForClass("unchained_monk");
    expect(uMonkArchs.every((a) => a.unchainedMonkCompatible === true)).toBe(true);
  });

  it("provides normalized EitR 2021 override manifest (187 feats, universal options, 13 weapon groups)", () => {
    const eitr = getEitrOverrides();
    expect(eitr).toBeDefined();
    expect(eitr?.totalFeatsCovered).toBe(187);
    expect(eitr?.weaponGroupUpgrades).toHaveLength(13);
    expect(eitr?.removedFeats).toHaveLength(19);
    expect(eitr?.universalCombatOptions.map((o) => o.name)).toEqual(
      expect.arrayContaining(["Risky Strike", "Defensive Stance"]),
    );
    expect(index.isEitrRemovedFeat("Power Attack")).toBe(true);
    expect(index.isEitrRemovedFeat("Dodge")).toBe(false);
    expect(index.getEitrWeaponGroupUpgrade("Weapon Focus")?.choiceSetRule.eitrGroupUpgrade).toBe(true);
  });

  it("supports custom loader and Foundry asset fetch loading without Foundry globals", async () => {
    const loadedFromFs = await loadCompiledRuleIndex((filename) =>
      readJson(path.join(OVERRIDES_DIR, filename)),
    );
    expect(loadedFromFs.getStats().featPrereqCount).toBe(featsPack.totalCount);
    expect(loadedFromFs.getCompiledSpellEffectLink("Haste")).toBeDefined();

    const fetchedUrls: string[] = [];
    const mockFetch: FetchLike = async (url: string) => {
      fetchedUrls.push(url);
      const fname = url.split("/").pop()!;
      return {
        ok: true,
        status: 200,
        json: async () => readJson(path.join(OVERRIDES_DIR, fname)),
      };
    };

    const loadedFromUrl = await loadCompiledRuleIndexFromBaseUrl(
      "systems/pf1-next/packs/next-overrides",
      mockFetch,
    );
    expect(fetchedUrls).toHaveLength(15);
    expect(fetchedUrls[0]).toContain("systems/pf1-next/packs/next-overrides/");
    expect(loadedFromUrl.getStats().archetypeCount).toBe(183);
    expect(loadedFromUrl.getStats().classAbilityCount).toBe(2478);
    expect(loadedFromUrl.getStats().racesCatalogCount).toBe(80);
    expect(loadedFromUrl.getStats().mythicPathsCount).toBe(6);
    expect(loadedFromUrl.getStats().technologyItemsCount).toBe(274);
    expect(loadedFromUrl.getStats().companionFeaturesCount).toBe(10);
    expect(loadedFromUrl.getStats().racialHdCount).toBe(13);
    expect(loadedFromUrl.getStats().ultimateEquipmentTablesCount).toBe(269);
    expect(loadedFromUrl.getStats().equipmentCatalogCount).toBe(
      equipmentCatalogPack.weapons.length
        + equipmentCatalogPack.ammo.length
        + equipmentCatalogPack.armors.length
        + equipmentCatalogPack.shields.length
        + equipmentCatalogPack.items.length,
    );
    expect(loadedFromUrl.getStats().curatedConsumableCount).toBe(curatedConsumablesPack.consumables.length);
    expect(loadedFromUrl.getStats().curatedSpellBuffCount).toBe(curatedSpellBuffsPack.spellBuffs.length);
    expect(loadedFromUrl.getStats().monsterCatalogCount).toBe(
      monsterCatalogPack.monsterTemplates.length
        + monsterCatalogPack.templateAbilities.length
        + monsterCatalogPack.monsterAbilities.length,
    );
    expect(loadedFromUrl.getStats().curatedMonsterOverlayCount).toBe(
      Object.keys(monsterCatalogPack.curatedOverlays.templates).length
        + Object.keys(monsterCatalogPack.curatedOverlays.abilities).length,
    );
    expect(manifest.counts.classAbilitiesCount).toBe(2478);
    expect(manifest.counts.classAbilitySubfolderCount).toBe(474);
    expect(manifest.counts.curatedOverridesApplied).toBe(330);
    expect(manifest.counts.racesCatalogCount).toBe(80);
    expect(manifest.counts.coreRacesCount).toBe(7);
    expect(manifest.counts.otherRacesCount).toBe(73);
    expect(manifest.counts.racesStructuredChanges).toBe(365);
    expect(manifest.counts.mythicPathsCount).toBe(6);
    expect(manifest.counts.technologyItemsCount).toBe(274);
    expect(manifest.counts.companionFeaturesCount).toBe(10);
    expect(manifest.counts.racialHdCount).toBe(13);
    expect(manifest.counts.ultimateEquipmentTablesCount).toBe(269);
    expect(manifest.counts.monsterCatalogEntries).toBe(430);
    expect(manifest.counts.curatedMonsterTemplates).toBe(44);
    expect(manifest.counts.curatedMonsterAbilities).toBe(64);
    expect(manifest.counts.curatedMonsterOverlayRules).toBe(268);
    expect(manifest.counts.totalValidatedRuleElements).toBe(20079);
    expect(coverageReport.validationGate.totalRuleElementsValidated).toBe(20079);
    expect(manifest.files[COMPILED_PACK_FILENAMES.racesCatalog]?.bytes).toBeGreaterThan(0);
    expect(manifest.files[COMPILED_PACK_FILENAMES.racesCatalog]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.files[COMPILED_PACK_FILENAMES.mythicTech]?.bytes).toBeGreaterThan(0);
    expect(manifest.files[COMPILED_PACK_FILENAMES.mythicTech]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.files[COMPILED_PACK_FILENAMES.companionsRhdUe]?.bytes).toBeGreaterThan(0);
    expect(manifest.files[COMPILED_PACK_FILENAMES.companionsRhdUe]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const manifestEntries = Object.entries(manifest.files);
    expect(manifestEntries).toHaveLength(14);
    for (const [fname, meta] of manifestEntries) {
      const filePath = path.join(OVERRIDES_DIR, fname);
      const rawBytes = fs.readFileSync(filePath);
      expect(rawBytes.byteLength, `manifest bytes mismatch for ${fname}`).toBe(meta.bytes);
      expect(fs.statSync(filePath).size, `disk size mismatch for ${fname}`).toBe(meta.bytes);
      expect(coverageReport.outputFileSizesBytes[fname], `report bytes mismatch for ${fname}`).toBe(meta.bytes);
      const actualSha256 = crypto.createHash("sha256").update(rawBytes).digest("hex");
      expect(actualSha256, `manifest sha256 mismatch for ${fname}`).toBe(meta.sha256);
    }
    expect(coverageReport.domains.archetypes.delayedFeaturesCompiled).toBe(6);
    expect(coverageReport.domains.classAbilities.classAbilitySubfolderCount).toBe(474);
    expect(coverageReport.domains.racesCatalog.racesCatalogCount).toBe(80);
    expect(coverageReport.domains.racesCatalog.coreRacesCount).toBe(7);
    expect(coverageReport.domains.racesCatalog.otherRacesCount).toBe(73);
    expect(coverageReport.domains.racesCatalog.racesStructuredChanges).toBe(365);
    expect(coverageReport.domains.mythicTechCatalog.mythicPathsCount).toBe(6);
    expect(coverageReport.domains.mythicTechCatalog.technologyItemsCount).toBe(274);
    expect(coverageReport.domains.companionsRhdUeCatalog.companionFeaturesCount).toBe(10);
    expect(coverageReport.domains.companionsRhdUeCatalog.racialHdCount).toBe(13);
    expect(coverageReport.domains.companionsRhdUeCatalog.ultimateEquipmentTablesCount).toBe(269);
    expect(coverageReport.domains.monsterCatalog.monsterCatalogEntries).toBe(430);
    expect(coverageReport.domains.monsterCatalog.curatedMonsterOverlayRules).toBe(268);
    expect(loadedFromUrl.getEitrOverrides()?.totalFeatsCovered).toBe(187);

    // Cleanly restores default singleton state
    resetDefaultCompiledRuleIndex();
    expect(getCompiledFeatPrereq("Power Attack")).toBeUndefined();
    setDefaultCompiledRuleIndex(index);
    expect(getCompiledFeatPrereq("Power Attack")).toBeDefined();
  });
});
