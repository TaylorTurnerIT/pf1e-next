import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateRuleElement } from "../../module/rules/index";
import {
  computeCybertechImplantationLoad,
  computeMythicProfile,
  computeRacialHdTotals,
  evaluateMythicSurge,
  evaluateTechChargeUsage,
  normalizeCreatureType,
  normalizeMythicPath,
  parseRollFormula,
  RACIAL_HD_TABLE,
  resolveTimewornGlitch,
  rollUltimateEquipmentTable,
  rollUltimateEquipmentTableSeeded,
  spendMythicPower,
  type RollTableEntry,
} from "../../module/rules/mythic-and-tech-engine";
import {
  type CompiledCompanionFeatureEntry,
  type CompiledCompanionsRhdUePack,
  type CompiledMythicPathEntry,
  type CompiledMythicTechPack,
  type CompiledRacialHdEntry,
  type CompiledTechItemEntry,
  type CompiledUltimateEquipmentTableEntry,
} from "../../module/rules/compiled-index";
import {
  COMPILED_PACK_FILENAMES,
  loadCompiledRuleIndex,
  computeMythicProfile as barrelComputeMythicProfile,
  evaluateTechChargeUsage as barrelEvaluateTechChargeUsage,
  computeAnimalCompanionProfile as barrelComputeAnimalCompanionProfile,
  evaluateKineticistBlast as barrelEvaluateKineticistBlast,
  computeFractionalBaseBonuses as barrelComputeFractionalBaseBonuses,
} from "../../module/rules/index";

const REPO_ROOT = path.resolve(__dirname, "../..");
const OVERRIDES_DIR = path.join(REPO_ROOT, "packs/next-overrides");
const MT_PATH = path.join(OVERRIDES_DIR, "compiled_mythic_tech.json");
const UE_PATH = path.join(OVERRIDES_DIR, "compiled_companions_rhd_ue.json");
const ENGINE_PATH = path.join(REPO_ROOT, "module/rules/mythic-and-tech-engine.ts");

const mtRaw = fs.readFileSync(MT_PATH, "utf8");
const mtCatalog = JSON.parse(mtRaw);
const ueRaw = fs.readFileSync(UE_PATH, "utf8");
const ueCatalog = JSON.parse(ueRaw);

describe("Wave C7-A1: compiled_mythic_tech.json integrity", () => {
  it("preserves original_book_verified: false and zero legacy pf1. references", () => {
    expect(mtCatalog.original_book_verified).toBe(false);
    expect(mtRaw).not.toMatch(/Compendium\.pf1\./);
    expect(mtRaw).not.toMatch(/@Compendium\[pf1\./);
    expect(mtRaw).not.toMatch(/"pf1\./);
    expect(mtCatalog.counts.legacyUuidCount).toBe(0);
    expect(mtCatalog.counts.invalidRulesCount).toBe(0);
  });

  it("contains all 6 Mythic Paths with verified HP/tier and valid rule elements", () => {
    expect(mtCatalog.mythicPaths).toHaveLength(6);
    const expectedHp: Record<string, number> = {
      archmage: 3,
      champion: 5,
      guardian: 5,
      hierophant: 4,
      marshal: 4,
      trickster: 4,
    };
    for (const mp of mtCatalog.mythicPaths) {
      expect(mp.original_book_verified).toBe(false);
      expect(mp.bonusHpPerTier).toBe(expectedHp[mp.slug]);
      expect(mp.hd).toBe(expectedHp[mp.slug]);
      expect(mp.uuid).toBe(`Compendium.pf1-next.mythic-paths.Item.${mp.id}`);
      for (const rule of mp.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `${mp.name} rule ${rule.id}: ${JSON.stringify(res)}`).toBe(true);
      }
    }
  });

  it("contains all 274 non-folder technology items with 100% valid TS rules", () => {
    expect(mtCatalog.counts.techFoldersSkipped).toBe(15);
    expect(mtCatalog.technologyItems).toHaveLength(274);
    expect(mtCatalog.counts.techCybertechWithImplantCount).toBe(26);
    expect(mtCatalog.counts.techArtifactsCount).toBe(24);
    expect(mtCatalog.counts.techItemsWithCapacityCount).toBe(158);
    expect(mtCatalog.counts.techItemsWithChangesCount).toBe(35);

    let validatedRules = 0;
    for (const item of mtCatalog.technologyItems) {
      expect(item.original_book_verified).toBe(false);
      expect(item.uuid).toBe(`Compendium.pf1-next.technology.Item.${item.id}`);
      for (const rule of item.rules) {
        const res = validateRuleElement(rule);
        expect(res.valid, `${item.name} rule ${rule.id}: ${JSON.stringify(res)}`).toBe(true);
        validatedRules += 1;
      }
    }
    expect(validatedRules).toBe(mtCatalog.counts.totalRulesCount - 6);

    const dermalIII = mtCatalog.technologyItems.find(
      (i: { name: string }) => i.name === "Dermal Plating (Mark III)",
    );
    expect(dermalIII).toBeDefined();
    expect(dermalIII.implant).toBe(4);
    expect(dermalIII.install).toBe(28);
    expect(dermalIII.rules[0]).toMatchObject({
      key: "FlatModifier",
      selector: "ac",
      bonusType: "naturalArmorEnhancement",
      value: 3,
    });

    const inhibitor = mtCatalog.technologyItems.find(
      (i: { name: string }) => i.name === "Memory Facet (Inhibitor)",
    );
    expect(inhibitor).toBeDefined();
    expect(inhibitor.rules).toHaveLength(5);
    for (const rule of inhibitor.rules) {
      expect(rule.value).toBe(-4);
      expect(rule.bonusType).toBe("penalty");
    }
  });

  it("keeps mythic-and-tech-engine.ts free of Foundry, DOM, and Node imports", () => {
    const src = fs.readFileSync(ENGINE_PATH, "utf8");
    expect(src).not.toMatch(/from\s+["'](?:node:|fs|path|crypto)/);
    expect(src).not.toMatch(/\brequire\s*\(/);
    expect(src).not.toMatch(/\b(document|window|globalThis\.game|game\.actors|foundry\.)\b/);
  });
});

describe("Wave C7-A1: compiled_companions_rhd_ue.json integrity", () => {
  it("preserves original_book_verified: false and zero legacy pf1. references", () => {
    expect(ueCatalog.original_book_verified).toBe(false);
    expect(ueRaw).not.toMatch(/Compendium\.pf1\./);
    expect(ueRaw).not.toMatch(/@Compendium\[pf1\./);
    expect(ueRaw).not.toMatch(/"pf1\./);
    expect(ueCatalog.counts.legacyUuidCount).toBe(0);
    expect(ueCatalog.counts.invalidRulesCount).toBe(0);
  });

  it("compiles all 10 non-folder companion features and preserves set operators without additive drift", () => {
    expect(ueCatalog.counts.companionFoldersSkipped).toBe(1);
    expect(ueCatalog.companionFeatures).toHaveLength(10);

    for (const feat of ueCatalog.companionFeatures) {
      expect(feat.original_book_verified).toBe(false);
      expect(feat.uuid).toBe(`Compendium.pf1-next.companion-features.Item.${feat.id}`);
      for (const rule of feat.rules) {
        expect(validateRuleElement(rule).valid).toBe(true);
      }
    }

    const srFeat = ueCatalog.companionFeatures.find(
      (f: { name: string }) => f.name === "Spell Resistance",
    );
    expect(srFeat.rawChanges).toHaveLength(1);
    expect(srFeat.rawChanges[0].operator).toBe("set");
    expect(srFeat.rules).toHaveLength(1);
    expect(srFeat.rules[0]).toMatchObject({
      key: "FlatModifier",
      selector: "sr",
      bonusType: "untyped",
      value: "5 + @classes.familiar.level",
      citation: { page: 83, originalBookVerified: false },
    });

    const familiar = ueCatalog.companionFeatures.find(
      (f: { name: string }) => f.name === "Familiar",
    );
    expect(familiar.rawChanges).toHaveLength(2);
    expect(familiar.rules).toHaveLength(1);
    expect(familiar.rules[0]).toMatchObject({
      key: "FlatModifier",
      selector: "ac",
      bonusType: "naturalArmor",
    });
  });

  it("compiles all 13 racial HD types matching RACIAL_HD_TABLE exactly", () => {
    expect(ueCatalog.racialHd).toHaveLength(13);
    for (const rhd of ueCatalog.racialHd) {
      expect(rhd.original_book_verified).toBe(false);
      expect(rhd.uuid).toBe(`Compendium.pf1-next.racial-hd.Item.${rhd.id}`);
      const norm = normalizeCreatureType(rhd.name);
      expect(norm).not.toBeNull();
      const def = RACIAL_HD_TABLE[norm!];
      expect(rhd.hd).toBe(def.hd);
      expect(rhd.bab).toBe(def.bab);
      expect(rhd.savingThrows).toEqual(def.saves);
      expect(rhd.skillsPerLevel).toBe(def.skillRanksPerHd);
      for (const rule of rhd.rules) {
        expect(validateRuleElement(rule).valid).toBe(true);
      }
    }
  });

  it("compiles all 269 Ultimate Equipment RollTables with rewritten pf1-next document references", () => {
    expect(ueCatalog.ultimateEquipmentTables).toHaveLength(269);
    expect(ueCatalog.counts.ultimateEquipmentResultsCount).toBe(3851);
    expect(ueCatalog.counts.ultimateEquipmentDocumentResultsCount).toBe(398);

    let docResultsSeen = 0;
    for (const tbl of ueCatalog.ultimateEquipmentTables) {
      expect(tbl.original_book_verified).toBe(false);
      expect(tbl.uuid).toBe(`Compendium.pf1-next.ultimate-equipment.RollTable.${tbl.id}`);
      for (const res of tbl.results) {
        expect(res.range[0]).toBeLessThanOrEqual(res.range[1]);
        if (res.type === "document") {
          docResultsSeen += 1;
          expect(res.documentCollection).toMatch(/^pf1-next\./);
          expect(res.documentUuid).toMatch(/^Compendium\.pf1-next\./);
        }
      }
    }
    expect(docResultsSeen).toBe(398);
  });
});

describe("Wave C7-A1: Mythic Tier Engine", () => {
  it("normalizes mythic path names/tags and fails closed on unknown inputs", () => {
    expect(normalizeMythicPath("mythicArchmage")).toBe("archmage");
    expect(normalizeMythicPath("Guardian")).toBe("guardian");
    expect(normalizeMythicPath("  trickster ")).toBe("trickster");
    expect(normalizeMythicPath("legendary")).toBeNull();
    expect(normalizeMythicPath(null)).toBeNull();
  });

  it("computes exact mythic power, surge die, bonus HP, and unlocks across tiers 1..10", () => {
    const t1 = computeMythicProfile({ path: "Archmage", tier: 1 });
    expect(t1.ok).toBe(true);
    if (!t1.ok) return;
    expect(t1.mythicPowerMax).toBe(5);
    expect(t1.bonusHp).toBe(3);
    expect(t1.surgeDie).toBe("1d6");
    expect(t1.universalUnlocks).toEqual(["Hard to Kill", "Surge"]);
    expect(t1.original_book_verified).toBe(false);

    const t4 = computeMythicProfile({ path: "Champion", tier: 4 });
    expect(t4.ok).toBe(true);
    if (!t4.ok) return;
    expect(t4.mythicPowerMax).toBe(11);
    expect(t4.bonusHp).toBe(20);
    expect(t4.surgeDie).toBe("1d8");
    expect(t4.universalUnlocks).toContain("Amazing Initiative");
    expect(t4.universalUnlocks).toContain("Recuperation");
    expect(t4.universalUnlocks).not.toContain("Mythic Saves");

    const t7 = computeMythicProfile({ path: "Hierophant", tier: 7 });
    expect(t7.ok).toBe(true);
    if (!t7.ok) return;
    expect(t7.surgeDie).toBe("1d10");
    expect(t7.bonusHp).toBe(28);
    expect(t7.universalUnlocks).toContain("Force of Will");
    expect(t7.universalUnlocks).not.toContain("Unstoppable");

    const t10 = computeMythicProfile({ path: "Guardian", tier: 10 });
    expect(t10.ok).toBe(true);
    if (!t10.ok) return;
    expect(t10.mythicPowerMax).toBe(23);
    expect(t10.bonusHp).toBe(50);
    expect(t10.surgeDie).toBe("1d12");
    expect(t10.universalUnlocks).toEqual([
      "Hard to Kill",
      "Surge",
      "Amazing Initiative",
      "Recuperation",
      "Mythic Saves",
      "Force of Will",
      "Unstoppable",
      "Immortal",
      "Legendary Hero",
    ]);
  });

  it("fails closed on invalid tier, invalid path, mythic power overspend, and out-of-range surge", () => {
    expect(computeMythicProfile({ path: "Champion", tier: 0 }).ok).toBe(false);
    expect(computeMythicProfile({ path: "Champion", tier: 11 }).ok).toBe(false);
    expect(computeMythicProfile({ path: "Champion", tier: 2.5 }).ok).toBe(false);
    expect(computeMythicProfile({ path: "InvalidPath", tier: 3 }).ok).toBe(false);

    const spendOk = spendMythicPower(5, 2);
    expect(spendOk).toEqual({ ok: true, previousPool: 5, spent: 2, remaining: 3 });
    expect(spendMythicPower(1, 2).ok).toBe(false);
    expect(spendMythicPower(5, 0).ok).toBe(false);
    expect(spendMythicPower(-1, 1).ok).toBe(false);

    const surgeOk = evaluateMythicSurge(10, 12);
    expect(surgeOk).toEqual({
      ok: true,
      tier: 10,
      surgeDie: "1d12",
      surgeDieSides: 12,
      rolledValue: 12,
      bonus: 12,
    });
    expect(evaluateMythicSurge(1, 7).ok).toBe(false);
    expect(evaluateMythicSurge(1, 0).ok).toBe(false);
  });
});

describe("Wave C7-A1: Technology Guide Engine", () => {
  it("conserves charges on standard items and forbids recharging on timeworn items", () => {
    const std = evaluateTechChargeUsage({
      capacity: 10,
      chargesRemaining: 6,
      cost: 2,
      isTimeworn: false,
      glitchRoll: 1,
    });
    expect(std.ok).toBe(true);
    if (!std.ok) return;
    expect(std.chargesRemaining).toBe(4);
    expect(std.canRecharge).toBe(true);
    expect(std.glitchTriggered).toBe(false);
    expect(std.activatesItem).toBe(true);

    const twSafe = evaluateTechChargeUsage({
      capacity: 10,
      chargesRemaining: 6,
      cost: 2,
      isTimeworn: true,
      glitchRoll: 2,
    });
    expect(twSafe.ok).toBe(true);
    if (!twSafe.ok) return;
    expect(twSafe.canRecharge).toBe(false);
    expect(twSafe.glitchTriggered).toBe(false);
    expect(twSafe.chargesRemaining).toBe(4);
  });

  it("handles all 5 timeworn glitch outcomes deterministically and fails closed on invalid inputs", () => {
    expect(resolveTimewornGlitch(1)).toMatchObject({ outcome: "no-effect", activatesItem: false });
    expect(resolveTimewornGlitch(30)).toMatchObject({
      outcome: "drain-extra-charge",
      extraChargesDrained: 1,
      activatesItem: true,
    });
    expect(resolveTimewornGlitch(50)).toMatchObject({ outcome: "jam", jammed: true });
    expect(resolveTimewornGlitch(75)).toMatchObject({ outcome: "shock", shockDamageFormula: "1d6" });
    expect(resolveTimewornGlitch(95)).toMatchObject({ outcome: "explode", destroyed: true });
    expect("ok" in resolveTimewornGlitch(0)).toBe(true);
    expect("ok" in resolveTimewornGlitch(101)).toBe(true);

    const drain = evaluateTechChargeUsage({
      capacity: 10,
      chargesRemaining: 3,
      cost: 1,
      isTimeworn: true,
      glitchRoll: 1,
      glitchOutcomeRoll: 30,
    });
    expect(drain.ok).toBe(true);
    if (!drain.ok) return;
    expect(drain.glitchTriggered).toBe(true);
    expect(drain.glitchOutcome).toBe("drain-extra-charge");
    expect(drain.extraChargesDrained).toBe(1);
    expect(drain.chargesRemaining).toBe(1);

    const drainClamped = evaluateTechChargeUsage({
      capacity: 10,
      chargesRemaining: 1,
      cost: 1,
      isTimeworn: true,
      glitchRoll: 1,
      glitchOutcomeRoll: 30,
    });
    expect(drainClamped.ok).toBe(true);
    if (!drainClamped.ok) return;
    expect(drainClamped.extraChargesDrained).toBe(0);
    expect(drainClamped.chargesRemaining).toBe(0);

    const explode = evaluateTechChargeUsage({
      capacity: 10,
      chargesRemaining: 8,
      cost: 1,
      isTimeworn: true,
      glitchRoll: 1,
      glitchOutcomeRoll: 99,
    });
    expect(explode.ok).toBe(true);
    if (!explode.ok) return;
    expect(explode.chargesRemaining).toBe(0);
    expect(explode.glitchOutcome).toBe("explode");
    expect(explode.activatesItem).toBe(false);

    expect(
      evaluateTechChargeUsage({ capacity: 10, chargesRemaining: 1, cost: 2, isTimeworn: false }).ok,
    ).toBe(false);
    expect(
      evaluateTechChargeUsage({ capacity: 10, chargesRemaining: 11, cost: 1, isTimeworn: false }).ok,
    ).toBe(false);
    expect(
      evaluateTechChargeUsage({
        capacity: 10,
        chargesRemaining: 5,
        cost: 1,
        isTimeworn: true,
        glitchRoll: 21,
      }).ok,
    ).toBe(false);
  });

  it("enforces TG p. 36 cybertech implantation limit <= Int score using real compiled items", () => {
    const dermalIII = mtCatalog.technologyItems.find(
      (i: { name: string }) => i.name === "Dermal Plating (Mark III)",
    );
    const dermalV = mtCatalog.technologyItems.find(
      (i: { name: string }) => i.name === "Dermal Plating (Mark V)",
    );
    const armsIronGod = mtCatalog.technologyItems.find(
      (i: { name: string }) => i.name === "Arms of the Iron God",
    );

    const totalPair = dermalIII.implant + dermalV.implant;
    const exactFit = computeCybertechImplantationLoad(totalPair, [
      { name: dermalIII.name, implantPoints: dermalIII.implant },
      { name: dermalV.name, implantPoints: dermalV.implant },
    ]);
    expect(exactFit.ok).toBe(true);
    expect(exactFit.usedImplantationPoints).toBe(totalPair);
    expect(exactFit.remainingImplantationPoints).toBe(0);

    const overCap = computeCybertechImplantationLoad(totalPair - 1, [
      { name: dermalIII.name, implantPoints: dermalIII.implant },
      { name: dermalV.name, implantPoints: dermalV.implant },
    ]);
    expect(overCap.ok).toBe(false);
    expect(overCap.overCapacity).toBe(true);
    expect(overCap.remainingImplantationPoints).toBe(-1);

    const tripleOver = computeCybertechImplantationLoad(totalPair, [
      { name: dermalIII.name, implantPoints: dermalIII.implant },
      { name: dermalV.name, implantPoints: dermalV.implant },
      { name: armsIronGod.name, implantPoints: armsIronGod.implant },
    ]);
    expect(tripleOver.ok).toBe(false);
    expect(computeCybertechImplantationLoad(-1, []).ok).toBe(false);
    expect(computeCybertechImplantationLoad(10, [{ name: "Bad", implantPoints: -2 }]).ok).toBe(false);
  });
});

describe("Wave C7-A1: Racial HD Progression Helper", () => {
  it("computes exact Dragon, Construct, Undead, Outsider, and Fey totals", () => {
    const dragon12 = computeRacialHdTotals("Dragon", 12, "huge");
    expect(dragon12).toMatchObject({
      ok: true,
      hdDie: "d12",
      bab: 12,
      saves: { fort: 8, ref: 8, will: 8 },
      baseSkillRanksTotal: 72,
      constructBonusHp: 0,
    });

    expect(computeRacialHdTotals("Construct", 10, "tiny")).toMatchObject({
      ok: true,
      constructBonusHp: 0,
    });
    expect(computeRacialHdTotals("Construct", 10, "sm")).toMatchObject({
      ok: true,
      constructBonusHp: 10,
    });
    expect(computeRacialHdTotals("Construct", 10, "med")).toMatchObject({
      ok: true,
      constructBonusHp: 20,
    });
    expect(computeRacialHdTotals("Construct", 10, "lg")).toMatchObject({
      ok: true,
      bab: 10,
      saves: { fort: 3, ref: 3, will: 3 },
      constructBonusHp: 30,
    });
    expect(computeRacialHdTotals("Construct", 10, "huge")).toMatchObject({
      ok: true,
      constructBonusHp: 40,
    });
    expect(computeRacialHdTotals("Construct", 10, "grg")).toMatchObject({
      ok: true,
      constructBonusHp: 60,
    });
    expect(computeRacialHdTotals("Construct", 10, "col")).toMatchObject({
      ok: true,
      constructBonusHp: 80,
    });

    expect(computeRacialHdTotals("Undead", 8)).toMatchObject({
      ok: true,
      hdDie: "d8",
      bab: 6,
      saves: { fort: 2, ref: 2, will: 6 },
      baseSkillRanksTotal: 32,
    });

    expect(computeRacialHdTotals("Outsider", 10)).toMatchObject({
      ok: true,
      hdDie: "d10",
      bab: 10,
      saves: { fort: 3, ref: 7, will: 7 },
      baseSkillRanksTotal: 60,
    });

    expect(computeRacialHdTotals("Fey", 6)).toMatchObject({
      ok: true,
      hdDie: "d6",
      bab: 3,
      saves: { fort: 2, ref: 5, will: 5 },
      baseSkillRanksTotal: 36,
    });

    expect(computeRacialHdTotals("magicalBeast", 4)).toMatchObject({ ok: true, bab: 4 });
    expect(computeRacialHdTotals("monstrous-humanoid", 4)).toMatchObject({ ok: true, bab: 4 });
  });

  it("fails closed on unknown creature type, negative HD, or invalid size", () => {
    expect(computeRacialHdTotals("cyborg", 5).ok).toBe(false);
    expect(computeRacialHdTotals("Dragon", -1).ok).toBe(false);
    expect(computeRacialHdTotals("Dragon", 1.5).ok).toBe(false);
    expect(computeRacialHdTotals("Construct", 5, "mega" as never).ok).toBe(false);
  });
});

describe("Wave C7-A1: Deterministic Ultimate Equipment Loot Roller", () => {
  const byId = new Map<string, RollTableEntry>();
  const byUuid = new Map<string, RollTableEntry>();
  for (const tbl of ueCatalog.ultimateEquipmentTables as RollTableEntry[]) {
    byId.set(tbl.id, tbl);
    if (tbl.uuid) byUuid.set(tbl.uuid, tbl);
  }
  const lookup = (idOrUuid: string) => byUuid.get(idOrUuid) ?? byId.get(idOrUuid);

  it("resolves exact range hits and nested sub-tables deterministically", () => {
    const ammoTable = byId.get("y7aKImUJ8DQV1UaB")!;
    expect(parseRollFormula(ammoTable.formula)).toEqual({ count: 1, sides: 100, modifier: 0 });

    const dryLoad = rollUltimateEquipmentTable(ammoTable, 1);
    expect(dryLoad.ok).toBe(true);
    if (!dryLoad.ok) return;
    expect(dryLoad.result.name).toBe("Dry Load");
    expect(dryLoad.chain).toEqual(["y7aKImUJ8DQV1UaB"]);

    const nested = rollUltimateEquipmentTable(ammoTable, 8, {
      tableLookup: lookup,
      subTableRolls: [1],
    });
    expect(nested.ok).toBe(true);
    if (!nested.ok) return;
    expect(nested.result.name).toBe("Bane Subtypes");
    expect(nested.subTableOutcome).not.toBeNull();
    expect(nested.chain).toEqual(["y7aKImUJ8DQV1UaB", "9KbFFApRPfwhlQjF"]);

    const seedA = rollUltimateEquipmentTableSeeded(ammoTable, 42, { tableLookup: lookup });
    const seedB = rollUltimateEquipmentTableSeeded(ammoTable, 42, { tableLookup: lookup });
    expect(seedA).toEqual(seedB);
  });

  it("fails closed on out-of-range rolls and RollTable cycles", () => {
    const ammoTable = byId.get("y7aKImUJ8DQV1UaB")!;
    expect(rollUltimateEquipmentTable(ammoTable, 0).ok).toBe(false);
    expect(rollUltimateEquipmentTable(ammoTable, 101).ok).toBe(false);

    const cyclicTable: RollTableEntry = {
      id: "cycleA",
      uuid: "Compendium.pf1-next.ultimate-equipment.RollTable.cycleA",
      name: "Cycle A",
      formula: "1d1",
      replacement: true,
      results: [
        {
          id: "r1",
          range: [1, 1],
          weight: 1,
          type: "document",
          name: "Self Loop",
          text: null,
          documentCollection: "pf1-next.ultimate-equipment",
          documentId: "cycleA",
          documentUuid: "Compendium.pf1-next.ultimate-equipment.RollTable.cycleA",
        },
      ],
    };
    const cyclicRes = rollUltimateEquipmentTable(cyclicTable, 1, {
      tableLookup: (k) => (k.includes("cycleA") ? cyclicTable : undefined),
      subTableRolls: [1],
    });
    expect(cyclicRes.ok).toBe(false);
    if (!cyclicRes.ok) {
      expect(cyclicRes.reason).toMatch(/cycle/i);
    }
  });
});

describe("Wave C7-B: 15-Pack CompiledRuleIndex & Rules Barrel Integration", () => {
  it("loads all 15 packs via loadCompiledRuleIndex() with O(1) id/slug/name/UUID alias lookups and barrel exports", async () => {
    expect(Object.keys(COMPILED_PACK_FILENAMES)).toHaveLength(15);
    expect(COMPILED_PACK_FILENAMES.mythicTech).toBe("compiled_mythic_tech.json");
    expect(COMPILED_PACK_FILENAMES.companionsRhdUe).toBe("compiled_companions_rhd_ue.json");

    const requested: string[] = [];
    const index = await loadCompiledRuleIndex((filename) => {
      requested.push(filename);
      return JSON.parse(fs.readFileSync(path.join(OVERRIDES_DIR, filename), "utf8"));
    });
    expect(requested).toHaveLength(15);

    const stats = index.getStats();
    expect(stats.mythicPathsCount).toBe(6);
    expect(stats.technologyItemsCount).toBe(274);
    expect(stats.companionFeaturesCount).toBe(10);
    expect(stats.racialHdCount).toBe(13);
    expect(stats.ultimateEquipmentTablesCount).toBe(269);
    expect(stats.original_book_verified).toBe(false);

    // Typed pack contracts
    const mtTyped: CompiledMythicTechPack = mtCatalog;
    const ueTyped: CompiledCompanionsRhdUePack = ueCatalog;
    expect(index.getAllCompiledMythicPaths()).toHaveLength(mtTyped.mythicPaths.length);
    expect(index.getAllCompiledTechItems()).toHaveLength(mtTyped.technologyItems.length);
    expect(index.getAllCompiledCompanionFeatures()).toHaveLength(ueTyped.companionFeatures.length);
    expect(index.getAllCompiledRacialHd()).toHaveLength(ueTyped.racialHd.length);
    expect(index.getAllCompiledUltimateEquipmentTables()).toHaveLength(ueTyped.ultimateEquipmentTables.length);

    // O(1) lookups across ID, slug, name, 4-seg, 3-seg, and legacy Compendium.pf1.* UUID aliases
    const archmage: CompiledMythicPathEntry | undefined = index.getCompiledMythicPath("archmage");
    expect(archmage?.name).toBe("Archmage");
    expect(index.getCompiledMythicPath(archmage!.id)?.slug).toBe("archmage");
    expect(index.getCompiledMythicPath("Archmage")?.slug).toBe("archmage");
    expect(index.getCompiledMythicPath(archmage!.uuid)?.slug).toBe("archmage");
    expect(index.getCompiledMythicPath(archmage!.uuid.replace(".Item.", "."))?.slug).toBe("archmage");
    expect(index.getCompiledMythicPath(archmage!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.slug).toBe("archmage");

    const arms: CompiledTechItemEntry | undefined = index.getCompiledTechItem("Arms of the Iron God");
    expect(arms?.id).toBe("VwjRtVmRcfForvE7");
    expect(index.getCompiledTechItem(arms!.id)?.name).toBe("Arms of the Iron God");
    expect(index.getCompiledTechItem("arms_of_the_iron_god")?.id).toBe(arms!.id);
    expect(index.getCompiledTechItem(arms!.uuid)?.id).toBe(arms!.id);
    expect(index.getCompiledTechItem(arms!.uuid.replace(".Item.", "."))?.id).toBe(arms!.id);
    expect(index.getCompiledTechItem(arms!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.id).toBe(arms!.id);

    const alertness: CompiledCompanionFeatureEntry | undefined = index.getCompiledCompanionFeature("Alertness");
    expect(alertness?.id).toBe("iYSmTvVIXZt2uMov");
    expect(index.getCompiledCompanionFeature(alertness!.id)?.name).toBe("Alertness");
    expect(index.getCompiledCompanionFeature(alertness!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.id).toBe(alertness!.id);

    const dragon: CompiledRacialHdEntry | undefined = index.getCompiledRacialHd("dragon");
    expect(dragon?.hdDie).toBe("d12");
    expect(index.getCompiledRacialHd(dragon!.id)?.slug).toBe("dragon");
    expect(index.getCompiledRacialHd("Dragon")?.slug).toBe("dragon");
    expect(index.getCompiledRacialHd(dragon!.uuid.replace(".Item.", "."))?.slug).toBe("dragon");

    const ammoTable: CompiledUltimateEquipmentTableEntry | undefined = index.getCompiledUltimateEquipmentTable("y7aKImUJ8DQV1UaB");
    expect(ammoTable?.name).toBe("+1 Ammunition Special Abilities");
    expect(index.getCompiledUltimateEquipmentTable("+1 Ammunition Special Abilities")?.id).toBe(ammoTable!.id);
    expect(index.getCompiledUltimateEquipmentTable(ammoTable!.uuid)?.id).toBe(ammoTable!.id);
    expect(index.getCompiledUltimateEquipmentTable(ammoTable!.uuid.replace(".RollTable.", "."))?.id).toBe(ammoTable!.id);
    expect(index.getCompiledUltimateEquipmentTable(ammoTable!.uuid.replace("Compendium.pf1-next.", "Compendium.pf1."))?.id).toBe(ammoTable!.id);

    // Barrel re-exports across all 4 Wave C7 engines (zero symbol collisions)
    expect(barrelComputeMythicProfile({ path: "champion", tier: 4 })).toMatchObject({ ok: true, bonusHp: 20 });
    expect(barrelEvaluateTechChargeUsage({ capacity: 10, chargesRemaining: 5, cost: 1, isTimeworn: false }).ok).toBe(true);
    expect(barrelComputeAnimalCompanionProfile({ classLevels: [{ classSlug: "druid", level: 4 }], totalCharacterLevel: 4 }).effectiveDruidLevel).toBe(4);
    expect(barrelEvaluateKineticistBlast({ kineticistLevel: 5, conMod: 4, currentHp: 50, currentBurn: 0, gatherMode: "move", rawInfusionBurn: 1 }).canUseBlast).toBe(true);
    expect(barrelComputeFractionalBaseBonuses([{ classSlug: "fighter", level: 1, babRate: "high", fortRate: "good", refRate: "poor", willRate: "poor" }]).fractionalBab).toBe(1);

    // Verify all 14 curated traits are projected cleanly into compiled_trait_rules.json (zero rule double-counting)
    for (const traitId of [
      "trait:fate_s_favored",
      "trait:blessed_touch",
      "trait:focused_burn",
      "trait:gifted_adept",
      "trait:magical_knack",
      "trait:two_world_magic",
      "trait:blade_of_the_society",
      "trait:arodenite_sword_training",
      "trait:careful_combatant",
      "trait:distance_aptitude",
      "trait:domineering",
      "trait:monster_challenger",
      "trait:outsider_ties",
      "trait:overwhelming_beauty",
    ]) {
      expect(index.getCompiledTraitEntry(traitId), `missing trait ${traitId}`).toBeDefined();
      expect(index.getCompiledItemEntry(traitId), `unexpected duplicate in items ${traitId}`).toBeUndefined();
    }
  });
});
