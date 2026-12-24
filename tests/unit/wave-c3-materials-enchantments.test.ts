import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type PF1RuleElementSource,
  type RollContext,
} from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  resolveIncomingDamage,
  validateRuleElement,
} from "../../module/rules";
import {
  ARMOR_SHIELD_ENCHANTMENTS,
  SPECIAL_MATERIALS,
  WEAPON_ENCHANTMENTS,
  evaluateArmorMaterialProfile,
  evaluateBurstCritBonusDice,
  evaluateEnchantmentBudget,
  evaluateWeaponMaterialProfile,
  normalizeMaterialId,
} from "../../module/rules/materials-and-enchantments";

interface EquipmentRecord {
  id: string;
  name: string;
  tag: string;
  pack: string;
  itemType: string;
  subType: string | null;
  equipmentSubtype: string | null;
  uuid: string;
  price: number | null;
  priceUnit: string | null;
  weight: number | null;
  hp: number | null;
  hardness: number | null;
  masterwork: boolean;
  enh: number | null;
  material: { normal: string | null; addon: string[] };
  weaponGroups: string[];
  weaponProperties: string[];
  damageFormula: string | null;
  damageTypes: string[];
  critRange: number | null;
  critMultiplier: number | null;
  armorAc: number | null;
  armorAcp: number | null;
  armorMaxDex: number | null;
  armorAsf: number | null;
  equipmentSlot: string | null;
  auraSchool: string | null;
  cl: number | null;
  original_book_verified: boolean;
}

interface OverlayEntry {
  id: string;
  name: string;
  original_book_verified: boolean;
  rules: PF1RuleElementSource[];
}

interface CompiledEquipmentCatalog {
  schemaVersion: string;
  original_book_verified: boolean;
  counts: Record<string, number>;
  weapons: EquipmentRecord[];
  ammo: EquipmentRecord[];
  armors: EquipmentRecord[];
  shields: EquipmentRecord[];
  items: EquipmentRecord[];
  curatedOverlays: {
    schemaVersion: string;
    original_book_verified: boolean;
    specialMaterials: Record<string, OverlayEntry>;
    weaponEnchantments: Record<string, OverlayEntry>;
    armorShieldEnchantments: Record<string, OverlayEntry>;
  };
}

const CATALOG_PATH = path.resolve(process.cwd(), "packs/next-overrides/compiled_equipment_catalog.json");
const RAW_CATALOG_TEXT = fs.readFileSync(CATALOG_PATH, "utf8");
const CATALOG = JSON.parse(RAW_CATALOG_TEXT) as CompiledEquipmentCatalog;

function emptyRollContext(options: Iterable<string> = []): RollContext {
  return {
    options: new Set(options),
    values: new Map(),
  };
}

describe("Wave C3 — Compiled Equipment Catalog & Curated Overlay Schema Validation", () => {
  it("meets structured pack count targets with honest provenance and zero legacy Compendium.pf1. UUIDs", () => {
    expect(CATALOG.original_book_verified).toBe(false);
    expect(CATALOG.curatedOverlays.original_book_verified).toBe(false);
    expect(RAW_CATALOG_TEXT).not.toContain("Compendium.pf1.");

    expect(CATALOG.weapons.length).toBeGreaterThanOrEqual(350);
    expect(CATALOG.ammo.length).toBeGreaterThanOrEqual(80);
    expect(CATALOG.armors.length).toBeGreaterThanOrEqual(50);
    expect(CATALOG.shields.length).toBeGreaterThanOrEqual(12);
    expect(CATALOG.items.length).toBeGreaterThanOrEqual(1500);

    for (const section of [CATALOG.weapons, CATALOG.ammo, CATALOG.armors, CATALOG.shields, CATALOG.items]) {
      for (const rec of section) {
        expect(rec.original_book_verified).toBe(false);
        expect(rec.uuid.startsWith(`Compendium.pf1-next.${rec.pack}.Item.`)).toBe(true);
      }
    }

    const fullPlate = CATALOG.armors.find((a) => a.name === "Full Plate");
    expect(fullPlate).toBeDefined();
    expect(fullPlate?.armorAc).toBe(9);
    expect(fullPlate?.armorAcp).toBe(6);
    expect(fullPlate?.armorMaxDex).toBe(1);
    expect(fullPlate?.armorAsf).toBe(35);
    expect(fullPlate?.weight).toBe(50);

    const buckler = CATALOG.shields.find((s) => s.name === "Buckler");
    expect(buckler).toBeDefined();
    expect(buckler?.armorAc).toBe(1);
    expect(buckler?.subType).toBe("shield");
  });

  it("validates 100% of curated Rule Elements with validateRuleElement() (0 invalid)", () => {
    const groups = [
      CATALOG.curatedOverlays.specialMaterials,
      CATALOG.curatedOverlays.weaponEnchantments,
      CATALOG.curatedOverlays.armorShieldEnchantments,
    ];
    expect(Object.keys(groups[0]!).length).toBeGreaterThanOrEqual(8);
    expect(Object.keys(groups[1]!).length).toBeGreaterThanOrEqual(20);
    expect(Object.keys(groups[2]!).length).toBeGreaterThanOrEqual(15);

    let totalValidated = 0;
    const failures: string[] = [];

    for (const group of groups) {
      for (const [entryId, entry] of Object.entries(group)) {
        expect(entry.original_book_verified).toBe(false);
        for (let i = 0; i < entry.rules.length; i += 1) {
          const res = validateRuleElement(entry.rules[i]);
          totalValidated += 1;
          if (!res.valid) {
            failures.push(`${entryId}[${i}]: ${res.errors.join("; ")}`);
          }
        }
      }
    }

    expect(failures).toEqual([]);
    expect(totalValidated).toBeGreaterThanOrEqual(50);
  });
});

describe("Wave C3 — Special Materials Algebraic Engine", () => {
  it("covers >= 20 canonical materials, >= 25 weapon enchants, and >= 18 armor/shield enchants", () => {
    expect(Object.keys(SPECIAL_MATERIALS).length).toBeGreaterThanOrEqual(20);
    expect(Object.keys(WEAPON_ENCHANTMENTS).length).toBeGreaterThanOrEqual(25);
    expect(Object.keys(ARMOR_SHIELD_ENCHANTMENTS).length).toBeGreaterThanOrEqual(18);
  });

  it("normalizes material aliases across casing/separators and fails closed on unknown inputs", () => {
    expect(normalizeMaterialId("silver")).toBe("alchemicalSilver");
    expect(normalizeMaterialId("alchemical-silver")).toBe("alchemicalSilver");
    expect(normalizeMaterialId("alchemical_silver")).toBe("alchemicalSilver");
    expect(normalizeMaterialId("cold iron")).toBe("coldIron");
    expect(normalizeMaterialId("cold-iron")).toBe("coldIron");
    expect(normalizeMaterialId("cold_iron")).toBe("coldIron");
    expect(normalizeMaterialId("coldIron")).toBe("coldIron");
    expect(normalizeMaterialId("angelskin")).toBe("angelSkin");
    expect(normalizeMaterialId("darkleaf-cloth")).toBe("darkleafCloth");

    // Adversarial fail-closed traps
    expect(normalizeMaterialId("unobtanium")).toBeNull();
    expect(normalizeMaterialId("")).toBeNull();
    expect(normalizeMaterialId("   ")).toBeNull();
    expect(normalizeMaterialId(null)).toBeNull();
    expect(normalizeMaterialId(42)).toBeNull();
  });

  it("enforces Mithral movement reduction WITHOUT lowering required proficiency (FeatSchedule.lean:240)", () => {
    const fullPlate = evaluateArmorMaterialProfile({
      baseCategory: "heavy",
      baseAcp: 6,
      baseMaxDex: 1,
      baseAsf: 35,
      baseWeight: 50,
      materialId: "mithral",
      masterwork: false,
    });
    expect(fullPlate.valid).toBe(true);
    expect(fullPlate.effectiveAcp).toBe(3);
    expect(fullPlate.signedAcp).toBe(-3);
    expect(fullPlate.effectiveMaxDex).toBe(3);
    expect(fullPlate.effectiveAsf).toBe(25);
    expect(fullPlate.effectiveWeight).toBe(25);
    expect(fullPlate.effectiveMovementCategory).toBe("medium");
    expect(fullPlate.requiredProficiencyCategory).toBe("heavy");
    expect(fullPlate.isNonMetal).toBe(false);
    expect(fullPlate.masterwork).toBe(true);

    // Floors ACP and ASF at 0; never drops negative
    const chainShirt = evaluateArmorMaterialProfile({
      baseCategory: "light",
      baseAcp: 2,
      baseMaxDex: 4,
      baseAsf: 10,
      baseWeight: 25,
      materialId: "mithral",
    });
    expect(chainShirt.effectiveAcp).toBe(0);
    expect(chainShirt.signedAcp).toBe(0);
    expect(chainShirt.effectiveAsf).toBe(0);
    expect(chainShirt.effectiveMovementCategory).toBe("light");
    expect(chainShirt.requiredProficiencyCategory).toBe("light");

    // Adversarial trap: negative baseAcp magnitude throws instead of silently clamping
    expect(() =>
      evaluateArmorMaterialProfile({
        baseCategory: "heavy",
        baseAcp: -6,
        baseMaxDex: 1,
        baseAsf: 35,
        baseWeight: 50,
        materialId: "mithral",
      }),
    ).toThrow(RangeError);
  });

  it("applies Alchemical Silver -1 ONLY to slashing/piercing and NEVER to bludgeoning or Mithral", () => {
    const silverSword = evaluateWeaponMaterialProfile({
      damageTypes: ["slashing"],
      materialId: "alchemical-silver",
    });
    expect(silverSword.valid).toBe(true);
    expect(silverSword.drBypassTraits).toEqual(["alchemicalSilver"]);
    expect(silverSword.damagePenalty).toBe(-1);

    const silverRapier = evaluateWeaponMaterialProfile({
      damageTypes: ["P"],
      materialId: "silver",
    });
    expect(silverRapier.damagePenalty).toBe(-1);

    const silverMace = evaluateWeaponMaterialProfile({
      damageTypes: ["bludgeoning"],
      materialId: "alchemicalSilver",
    });
    expect(silverMace.drBypassTraits).toEqual(["alchemicalSilver"]);
    expect(silverMace.damagePenalty).toBe(0);

    const mithralSword = evaluateWeaponMaterialProfile({
      damageTypes: ["slashing"],
      materialId: "mithral",
    });
    expect(mithralSword.treatedAs).toBe("alchemicalSilver");
    expect(mithralSword.drBypassTraits).toEqual(["alchemicalSilver"]);
    expect(mithralSword.damagePenalty).toBe(0);
  });

  it("enforces Adamantine armor DR, weapon hardness < 20, and ranged-launcher non-transfer", () => {
    const light = evaluateArmorMaterialProfile({
      baseCategory: "light",
      baseAcp: 2,
      baseMaxDex: 4,
      baseAsf: 20,
      baseWeight: 25,
      materialId: "adamantine",
    });
    expect(light.grantedDR?.value).toBe(1);

    const medium = evaluateArmorMaterialProfile({
      baseCategory: "medium",
      baseAcp: 4,
      baseMaxDex: 3,
      baseAsf: 25,
      baseWeight: 30,
      materialId: "adamantine",
    });
    expect(medium.grantedDR?.value).toBe(2);

    const heavy = evaluateArmorMaterialProfile({
      baseCategory: "heavy",
      baseAcp: 6,
      baseMaxDex: 1,
      baseAsf: 35,
      baseWeight: 50,
      materialId: "adamantine",
    });
    expect(heavy.grantedDR?.value).toBe(3);

    const meleeWeapon = evaluateWeaponMaterialProfile({
      damageTypes: ["slashing"],
      materialId: "adamantine",
    });
    expect(meleeWeapon.drBypassTraits).toEqual(["adamantine"]);
    expect(meleeWeapon.ignoresHardnessBelow).toBe(20);

    const ammo = evaluateWeaponMaterialProfile({
      damageTypes: ["piercing"],
      materialId: "adamantine",
      isAmmo: true,
    });
    expect(ammo.drBypassTraits).toEqual(["adamantine"]);
    expect(ammo.ignoresHardnessBelow).toBe(20);

    // Adversarial trap: adamantine bow NEVER passes adamantine DR or hardness bypass to non-adamantine arrows
    const bowLauncher = evaluateWeaponMaterialProfile({
      damageTypes: ["piercing"],
      materialId: "adamantine",
      isRangedLauncher: true,
    });
    expect(bowLauncher.drBypassTraits).toEqual([]);
    expect(bowLauncher.ignoresHardnessBelow).toBeNull();

    // ME-03: Adamantine shields grant NO DR and are disallowed by CRB p. 154
    const adamantineShield = evaluateArmorMaterialProfile({
      baseCategory: "light",
      itemKind: "shield",
      baseAcp: 2,
      baseMaxDex: null,
      baseAsf: 15,
      baseWeight: 15,
      materialId: "adamantine",
    });
    expect(adamantineShield.valid).toBe(false);
    expect(adamantineShield.grantedDR).toBeNull();

    // ME-03: Alchemical Silver ranged launcher never applies -1 penalty to normal steel arrows
    const silverBowLauncher = evaluateWeaponMaterialProfile({
      damageTypes: ["piercing"],
      materialId: "alchemicalSilver",
      isRangedLauncher: true,
    });
    expect(silverBowLauncher.drBypassTraits).toEqual([]);
    expect(silverBowLauncher.damagePenalty).toBe(0);
  });

  it("enforces Noqual ACP -3 reduction, +20% ASF, movement step-down, and proficiency invariance (ME-01)", () => {
    const noqualFullPlate = evaluateArmorMaterialProfile({
      baseCategory: "heavy",
      baseAcp: 6,
      baseMaxDex: 1,
      baseAsf: 35,
      baseWeight: 50,
      materialId: "noqual",
    });
    expect(noqualFullPlate.valid).toBe(true);
    expect(noqualFullPlate.effectiveAcp).toBe(3);
    expect(noqualFullPlate.signedAcp).toBe(-3);
    expect(noqualFullPlate.effectiveMaxDex).toBe(3);
    expect(noqualFullPlate.effectiveAsf).toBe(55);
    expect(noqualFullPlate.effectiveWeight).toBe(25);
    expect(noqualFullPlate.effectiveMovementCategory).toBe("medium");
    expect(noqualFullPlate.requiredProficiencyCategory).toBe("heavy");

    const noqualMedium = evaluateArmorMaterialProfile({
      baseCategory: "medium",
      baseAcp: 4,
      baseMaxDex: 3,
      baseAsf: 25,
      baseWeight: 30,
      materialId: "noqual",
    });
    expect(noqualMedium.effectiveAcp).toBe(1);
    expect(noqualMedium.effectiveAsf).toBe(45);
    expect(noqualMedium.effectiveMovementCategory).toBe("light");
    expect(noqualMedium.requiredProficiencyCategory).toBe("medium");

    const noqualShield = evaluateArmorMaterialProfile({
      baseCategory: "light",
      itemKind: "shield",
      baseAcp: 2,
      baseMaxDex: null,
      baseAsf: 15,
      baseWeight: 10,
      materialId: "noqual",
    });
    expect(noqualShield.effectiveAcp).toBe(0);
    expect(noqualShield.effectiveAsf).toBe(35);
    expect(noqualShield.effectiveWeight).toBe(5);
  });

  it("models Cold Iron +2000 gp surcharge, Darkwood shield ACP -2, and Dragonhide non-metal", () => {
    const coldIron = evaluateWeaponMaterialProfile({
      damageTypes: ["piercing"],
      materialId: "cold iron",
    });
    expect(coldIron.drBypassTraits).toEqual(["coldIron"]);
    expect(coldIron.enchantmentSurchargeGp).toBe(2000);

    const enchantedColdIron = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: [],
      basePriceGp: 30,
      materialId: "coldIron",
    });
    expect(enchantedColdIron.legal).toBe(true);
    expect(enchantedColdIron.materialSurchargeGp).toBe(2000);
    expect(enchantedColdIron.enhancementCostGp).toBe(2000);
    expect(enchantedColdIron.masterworkCostGp).toBe(300);
    expect(enchantedColdIron.totalPriceGp).toBe(4330);

    // Non-enchanted Cold Iron incurs 0 surcharge
    const mundaneColdIron = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 0,
      specialAbilityIds: [],
      basePriceGp: 30,
      materialId: "coldIron",
      masterwork: true,
    });
    expect(mundaneColdIron.materialSurchargeGp).toBe(0);

    const darkwoodShield = evaluateArmorMaterialProfile({
      baseCategory: "light",
      itemKind: "shield",
      baseAcp: 2,
      baseMaxDex: null,
      baseAsf: 15,
      baseWeight: 10,
      materialId: "darkwood",
    });
    expect(darkwoodShield.effectiveAcp).toBe(0);
    expect(darkwoodShield.effectiveWeight).toBe(5);
    expect(darkwoodShield.effectiveMaxDex).toBeNull();
    expect(darkwoodShield.isNonMetal).toBe(true);

    const dragonhide = evaluateArmorMaterialProfile({
      baseCategory: "medium",
      baseAcp: 4,
      baseMaxDex: 3,
      baseAsf: 25,
      baseWeight: 30,
      materialId: "dragonhide",
    });
    expect(dragonhide.isNonMetal).toBe(true);
    expect(dragonhide.masterwork).toBe(true);
  });
});

describe("Wave C3 — Enchantment Budget Conservation Laws & Burst Dice", () => {
  it("computes legal weapon and armor/shield enhancement pricing exactly", () => {
    const sword = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: ["flaming", "keen"],
      basePriceGp: 15,
      damageTypes: ["slashing"],
    });
    expect(sword.legal).toBe(true);
    expect(sword.totalEffectiveBonus).toBe(3);
    expect(sword.enhancementCostGp).toBe(18000);
    expect(sword.masterworkCostGp).toBe(300);
    expect(sword.totalPriceGp).toBe(18315);

    const shadowArmor = evaluateEnchantmentBudget({
      kind: "armor",
      baseEnhancement: 1,
      specialAbilityIds: ["shadow"],
      basePriceGp: 100,
    });
    expect(shadowArmor.legal).toBe(true);
    expect(shadowArmor.totalEffectiveBonus).toBe(1);
    expect(shadowArmor.enhancementCostGp).toBe(1000);
    expect(shadowArmor.flatAbilityCostGp).toBe(3750);
    expect(shadowArmor.masterworkCostGp).toBe(150);
    expect(shadowArmor.totalPriceGp).toBe(5000);
  });

  it("rejects baseEnhancement === 0 with special abilities, +10 overflow, duplicates, and incompatibilities", () => {
    const noBaseEnh = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 0,
      specialAbilityIds: ["flaming"],
    });
    expect(noBaseEnh.legal).toBe(false);
    expect(noBaseEnh.errors.some((e) => e.includes("+1 enhancement bonus"))).toBe(true);

    const overCap = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 5,
      specialAbilityIds: ["vorpal", "flaming"],
      damageTypes: ["slashing"],
    });
    expect(overCap.legal).toBe(false);
    expect(overCap.totalEffectiveBonus).toBe(11);
    expect(overCap.errors.some((e) => e.includes("+10"))).toBe(true);

    const dup = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: ["flaming", "flaming"],
    });
    expect(dup.legal).toBe(false);

    const alignedConflict = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: ["holy", "unholy"],
    });
    expect(alignedConflict.legal).toBe(false);

    const fortStack = evaluateEnchantmentBudget({
      kind: "armor",
      baseEnhancement: 1,
      specialAbilityIds: ["fortificationLight", "fortificationHeavy"],
    });
    expect(fortStack.legal).toBe(false);

    const keenBludgeon = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: ["keen"],
      damageTypes: ["bludgeoning"],
    });
    expect(keenBludgeon.legal).toBe(false);

    const agileGreatclub = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: ["agile"],
      isFinesseable: false,
      weaponHandedness: "2h",
    });
    expect(agileGreatclub.legal).toBe(false);

    const shieldInvuln = evaluateEnchantmentBudget({
      kind: "shield",
      baseEnhancement: 1,
      specialAbilityIds: ["invulnerability"],
    });
    expect(shieldInvuln.legal).toBe(false);

    const heavyBrawling = evaluateEnchantmentBudget({
      kind: "armor",
      baseEnhancement: 1,
      specialAbilityIds: ["brawling"],
      armorCategory: "heavy",
    });
    expect(heavyBrawling.legal).toBe(false);

    // ME-02: Enforce material.allowed[kind] and melee-only on keen/furious
    expect(
      evaluateEnchantmentBudget({
        kind: "shield",
        baseEnhancement: 1,
        specialAbilityIds: [],
        materialId: "adamantine",
      }).legal,
    ).toBe(false);
    expect(
      evaluateEnchantmentBudget({
        kind: "armor",
        baseEnhancement: 1,
        specialAbilityIds: [],
        materialId: "alchemicalSilver",
      }).legal,
    ).toBe(false);
    expect(
      evaluateEnchantmentBudget({
        kind: "weapon",
        baseEnhancement: 1,
        specialAbilityIds: [],
        materialId: "dragonhide",
      }).legal,
    ).toBe(false);
    expect(
      evaluateEnchantmentBudget({
        kind: "weapon",
        baseEnhancement: 1,
        specialAbilityIds: ["keen"],
        damageTypes: ["piercing"],
        isRanged: true,
      }).legal,
    ).toBe(false);
    expect(
      evaluateEnchantmentBudget({
        kind: "weapon",
        baseEnhancement: 1,
        specialAbilityIds: ["furious"],
        isRanged: true,
      }).legal,
    ).toBe(false);
    expect(ARMOR_SHIELD_ENCHANTMENTS.comfort.acpReduction).toBe(1);
  });

  it("returns exact burst crit bonus dice (x1 -> null, x2 -> 1d10, x3 -> 2d10, x4+ -> 3d10)", () => {
    expect(evaluateBurstCritBonusDice(1)).toBeNull();
    expect(evaluateBurstCritBonusDice(0)).toBeNull();
    expect(evaluateBurstCritBonusDice(2)).toBe("1d10");
    expect(evaluateBurstCritBonusDice(3)).toBe("2d10");
    expect(evaluateBurstCritBonusDice(4)).toBe("3d10");
    expect(evaluateBurstCritBonusDice(5)).toBe("3d10");
  });
});

describe("Wave C3 — Live ActorPreparationPipeline Execution of Curated Overlays", () => {
  const pipeline = createActorPreparationPipeline();

  it("activates Bane (+2 atk/dmg & +2d6) strictly at Stage 5 when target:bane-matched is active (ME-04)", () => {
    const baneRules = CATALOG.curatedOverlays.weaponEnchantments.bane!.rules;

    const prepared = pipeline.prepare({
      actorId: "bane-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      items: [{ id: "w1", name: "Bane Sword", type: "weapon", enabled: true, rules: baneRules }],
      rollOptionToggles: { "target:bane-matched": false },
      bab: 5,
      baseAbilities: { str: 10 },
    });
    expect(prepared.stage4.derived.attack.melee).toBe(5);
    expect(prepared.stage4.derived.damage.melee).toBe(0);
    expect(prepared.stage4.derived.damageDice.extraDice).toHaveLength(0);

    const unmatchedRoll = pipeline.evaluateRollContext(prepared, "melee-attack");
    expect(unmatchedRoll.domainDelta).toBe(0);

    const matchedAtk = pipeline.evaluateRollContext(prepared, "melee-attack", ["target:bane-matched"]);
    expect(matchedAtk.domainDelta).toBe(2);
    const matchedDmg = pipeline.evaluateRollContext(prepared, "melee-damage", ["target:bane-matched"]);
    expect(matchedDmg.domainDelta).toBe(2);
    expect(matchedDmg.damageDice.extraDice).toHaveLength(1);
    expect(matchedDmg.damageDice.extraDice[0]?.formula).toBe("2d6");
    expect(matchedDmg.damageDice.extraDice[0]?.multiplyOnCrit).toBe(false);
  });

  it("activates Furious (+2 melee atk/dmg) strictly while self:mode:rage is active", () => {
    const furiousRules = CATALOG.curatedOverlays.weaponEnchantments.furious!.rules;

    const calm = pipeline.prepare({
      actorId: "furious-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      items: [{ id: "w2", name: "Furious Greataxe", type: "weapon", enabled: true, rules: furiousRules }],
      rollOptionToggles: { "self:mode:rage": false },
      bab: 6,
      baseAbilities: { str: 10 },
    });
    expect(calm.stage4.derived.attack.melee).toBe(6);
    expect(calm.stage4.derived.damage.melee).toBe(0);

    const raging = pipeline.prepare({
      actorId: "furious-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      items: [{ id: "w2", name: "Furious Greataxe", type: "weapon", enabled: true, rules: furiousRules }],
      rollOptionToggles: { "self:mode:rage": true },
      bab: 6,
      baseAbilities: { str: 10 },
    });
    expect(raging.stage4.derived.attack.melee).toBe(8);
    expect(raging.stage4.derived.damage.melee).toBe(2);
  });

  it("activates Menacing (+2 melee attack) strictly at roll time when attack:flanking is active (ME-04)", () => {
    const menacingRules = CATALOG.curatedOverlays.weaponEnchantments.menacing!.rules;
    const prepared = pipeline.prepare({
      actorId: "menacing-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      items: [{ id: "w4", name: "Menacing Dagger", type: "weapon", enabled: true, rules: menacingRules }],
      bab: 5,
      baseAbilities: { str: 10 },
    });
    expect(prepared.stage4.derived.attack.melee).toBe(5);
    const notFlanking = pipeline.evaluateRollContext(prepared, "melee-attack");
    expect(notFlanking.domainDelta).toBe(0);
    const flanking = pipeline.evaluateRollContext(prepared, "melee-attack", ["attack:flanking"]);
    expect(flanking.domainDelta).toBe(2);
  });

  it("enforces Courageous morale bonus ONLY on Stage 5 source:fear saves (never attack, damage, or non-fear saves)", () => {
    const courageousRules = CATALOG.curatedOverlays.weaponEnchantments.courageous!.rules;

    const prepared = pipeline.prepare({
      actorId: "courageous-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      items: [{ id: "w3", name: "Courageous Blade", type: "weapon", enabled: true, rules: courageousRules }],
      rollOptionToggles: { "source:fear": false },
      bab: 4,
      baseAbilities: { str: 10, con: 10, dex: 10, wis: 10 },
      baseSaves: { fort: 4, ref: 1, will: 1 },
    });
    expect(prepared.stage4.derived.saves.fort).toBe(4);
    expect(prepared.stage4.derived.saves.ref).toBe(1);
    expect(prepared.stage4.derived.saves.will).toBe(1);
    expect(prepared.stage4.derived.attack.melee).toBe(4);
    expect(prepared.stage4.derived.damage.melee).toBe(0);

    // Non-fear save gets 0
    expect(pipeline.evaluateRollContext(prepared, "will").domainDelta).toBe(0);
    // Fear saves get +1 morale
    expect(pipeline.evaluateRollContext(prepared, "fort", ["source:fear"]).domainDelta).toBe(1);
    expect(pipeline.evaluateRollContext(prepared, "ref", ["source:fear"]).domainDelta).toBe(1);
    expect(pipeline.evaluateRollContext(prepared, "will", ["source:fear"]).domainDelta).toBe(1);
    // Attack and damage NEVER benefit even under source:fear
    expect(pipeline.evaluateRollContext(prepared, "melee-attack", ["source:fear"]).domainDelta).toBe(0);
    expect(pipeline.evaluateRollContext(prepared, "melee-damage", ["source:fear"]).domainDelta).toBe(0);
  });

  it("replaces Comfort dead acp FlatModifier with hidden RollOption + acpReduction metadata (ME-04)", () => {
    const comfortOverlay = CATALOG.curatedOverlays.armorShieldEnchantments.comfort! as OverlayEntry & {
      acpReduction?: number;
    };
    expect(comfortOverlay.acpReduction).toBe(1);
    expect(comfortOverlay.rules).toHaveLength(1);
    expect(comfortOverlay.rules[0]?.key).toBe("RollOption");
    expect((comfortOverlay.rules[0] as { option?: string }).option).toBe("defense:armor:comfort");
  });

  it("enforces Shadow competence non-stacking (max 15, never 5+15=20)", () => {
    const shadow = CATALOG.curatedOverlays.armorShieldEnchantments.shadow!.rules;
    const shadowGreater = CATALOG.curatedOverlays.armorShieldEnchantments.shadowGreater!.rules;

    const prepared = pipeline.prepare({
      actorId: "shadow-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      items: [
        { id: "a1", name: "Shadow Leather", type: "equipment", enabled: true, rules: shadow },
        { id: "a2", name: "Greater Shadow Leather", type: "equipment", enabled: true, rules: shadowGreater },
      ],
    });
    expect(prepared.stage3.totals.get("skill:ste")).toBe(15);
    expect(prepared.stage3.shadowed.some((s) => s.target === "skill:stealth" && s.bonusType === "competence")).toBe(true);
  });

  it("applies Brawling strictly to unarmed strikes and grapple CMB/CMD", () => {
    const brawling = CATALOG.curatedOverlays.armorShieldEnchantments.brawling!.rules;

    const armed = pipeline.prepare({
      actorId: "brawling-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(),
      items: [{ id: "a3", name: "Brawling Shirt", type: "equipment", enabled: true, rules: brawling }],
      bab: 5,
      baseAbilities: { str: 10, dex: 10 },
    });
    expect(armed.stage4.derived.attack.melee).toBe(5);
    expect(armed.stage4.derived.damage.melee).toBe(0);
    expect(armed.stage4.derived.cmb).toBe(5);

    const unarmedGrapple = pipeline.prepare({
      actorId: "brawling-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(["weapon:category:unarmed", "maneuver:grapple"]),
      items: [{ id: "a3", name: "Brawling Shirt", type: "equipment", enabled: true, rules: brawling }],
      bab: 5,
      baseAbilities: { str: 10, dex: 10 },
    });
    expect(unarmedGrapple.stage4.derived.attack.melee).toBe(7);
    expect(unarmedGrapple.stage4.derived.damage.melee).toBe(2);
    expect(unarmedGrapple.stage4.derived.cmb).toBe(7);
    expect(unarmedGrapple.stage4.derived.cmd.total).toBe(17);
  });

  it("keeps Invulnerability DR 5/magic and Adamantine Armor DR 3/- distinct and applies highest per hit", () => {
    const invuln = CATALOG.curatedOverlays.armorShieldEnchantments.invulnerability!.rules;
    const adamantine = CATALOG.curatedOverlays.specialMaterials.adamantine!.rules;

    const prepared = pipeline.prepare({
      actorId: "dr-test",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyRollContext(["self:armor:heavy"]),
      items: [
        { id: "a4", name: "Adamantine Full Plate of Invulnerability", type: "equipment", enabled: true, rules: [...invuln, ...adamantine] },
      ],
    });
    const defs = prepared.stage4.derived.defenses;
    expect(defs.dr).toHaveLength(2);
    expect(defs.dr.find((d) => d.value === 5 && d.bypassTraits.includes("magic"))).toBeDefined();
    expect(defs.dr.find((d) => d.value === 3 && d.bypassLogic === "none")).toBeDefined();

    // Non-magical hit of 10: highest mitigation wins (DR 5/magic absorbs 5, NOT 5+3=8!)
    const nonMagicHit = resolveIncomingDamage(defs, [{ amount: 10, damageType: "slashing", isMagical: false }]);
    expect(nonMagicHit.totalDamage).toBe(5);

    // Magical hit of 10: DR 5/magic bypassed, DR 3/- absorbs 3 -> 7 damage
    const magicHit = resolveIncomingDamage(defs, [{ amount: 10, damageType: "slashing", isMagical: true, enhancementBonus: 1 }]);
    expect(magicHit.totalDamage).toBe(7);
  });
});
