import { describe, expect, it } from "vitest";
import type { PF1RuleElementSource } from "../../module/engine/types";
import { createActorPreparationPipeline, validateRuleElement } from "../../module/rules";
import {
  ARMOR_SHIELD_ENCHANTMENTS,
  SPECIAL_MATERIALS,
  WEAPON_ENCHANTMENTS,
  evaluateEnchantmentBudget,
  evaluateMaterialBaseCostGp,
  getAuraStrengthFromCasterLevel,
  type ArmorShieldEnchantmentId,
  type WeaponEnchantmentId,
} from "../../module/rules/materials-and-enchantments";
import {
  addSpecialAbility,
  buildForgeAbilityRules,
  buildForgeItemUpdate,
  createInitialForgeState,
  evaluateForgeState,
  filterSpecialAbilities,
  formatAuraLabel,
  getEnhancementDrBypassMilestones,
  getGroupedMaterialsForForge,
  getMaterialImpactSummary,
  removeSpecialAbility,
  setAbilityChoice,
  setForgeMaterial,
  setForgeQuality,
  setPriceOverride,
  type ForgeItemSnapshot,
  type MagicItemForgeState,
} from "../../module/ux-next/item-authoring/magic-item-forge";

function makeWeaponItem(overrides: Partial<ForgeItemSnapshot> = {}): ForgeItemSnapshot {
  return {
    id: "item-longsword",
    name: "Longsword",
    type: "weapon",
    system: {
      subType: "martial",
      weaponSubtype: "1h",
      masterwork: false,
      enh: null,
      price: { base: 15, unit: "gp" },
      weight: { value: 4 },
      damageTypes: ["slashing"],
      properties: [],
      material: {
        base: { value: "steel" },
        normal: { value: "" },
        addon: [],
      },
      mods: {},
      rules: [],
      ...(overrides.system ?? {}),
    },
    flags: overrides.flags,
  };
}

function makeBreastplateItem(overrides: Partial<ForgeItemSnapshot> = {}): ForgeItemSnapshot {
  return {
    id: "item-breastplate",
    name: "Breastplate",
    type: "equipment",
    system: {
      subType: "armor",
      equipmentSubtype: "mediumArmor",
      masterwork: false,
      price: { base: 200, unit: "gp" },
      weight: { value: 30 },
      armor: {
        value: 6,
        dex: 3,
        acp: 4,
        enh: null,
        material: {
          base: { value: "steel" },
          normal: { value: "" },
          addon: [],
        },
      },
      mods: {},
      rules: [],
      ...(overrides.system ?? {}),
    },
    flags: overrides.flags,
  };
}

function makeShieldItem(overrides: Partial<ForgeItemSnapshot> = {}): ForgeItemSnapshot {
  return {
    id: "item-heavy-shield",
    name: "Heavy Wooden Shield",
    type: "equipment",
    system: {
      subType: "shield",
      equipmentSubtype: "heavyShield",
      masterwork: false,
      price: { base: 7, unit: "gp" },
      weight: { value: 10 },
      armor: {
        value: 2,
        dex: null,
        acp: 2,
        enh: null,
        material: {
          base: { value: "wood" },
          normal: { value: "" },
          addon: [],
        },
      },
      mods: {},
      rules: [],
      ...(overrides.system ?? {}),
    },
    flags: overrides.flags,
  };
}

/**
 * Pure simulation of PhysicalItemModel.getValue() price composition (physical-item-model.mjs:768-905)
 * to assert zero double-charging against Forge update payloads.
 */
function simulateNativePhysicalItemGetValueGp(params: {
  readonly kind: "weapon" | "armor" | "shield";
  readonly basePriceGp: number;
  readonly baseWeightLb: number;
  readonly armorCategory?: "light" | "medium" | "heavy";
  readonly weaponHandedness?: "light" | "1h" | "2h";
  readonly updateData: Readonly<Record<string, unknown>>;
}): number {
  const { kind, updateData } = params;
  const basePrice = (updateData["system.price.base"] as number | undefined) ?? params.basePriceGp;
  const masterwork = Boolean(updateData["system.masterwork"]);
  const baseEnh = Number(
    kind === "weapon" ? (updateData["system.enh"] ?? 0) : (updateData["system.armor.enh"] ?? 0),
  ) || 0;
  const matPath = kind === "weapon" ? "system.material" : "system.armor.material";
  const normalMatId = (updateData[`${matPath}.normal.value`] as string | undefined) || null;
  const mat = normalMatId && normalMatId in SPECIAL_MATERIALS
    ? SPECIAL_MATERIALS[normalMatId as keyof typeof SPECIAL_MATERIALS]
    : null;

  let modEnhTotal = 0;
  let modFlatGpTotal = 0;
  for (const [key, val] of Object.entries(updateData)) {
    if (key.startsWith("system.mods.") && !key.includes("-=") && val && typeof val === "object") {
      const mod = val as { price?: { enh?: number; value?: number } };
      modEnhTotal += mod.price?.enh ?? 0;
      modFlatGpTotal += mod.price?.value ?? 0;
    }
  }

  const totalEnh = baseEnh + modEnhTotal;
  const matBaseCost = evaluateMaterialBaseCostGp({
    kind,
    material: mat,
    basePriceGp: basePrice,
    baseWeightLb: params.baseWeightLb,
    armorCategory: params.armorCategory,
    weaponHandedness: params.weaponHandedness,
  });
  const mwkCost = masterwork && !mat?.masterworkIncluded ? (kind === "weapon" ? 300 : 150) : 0;
  const enhMult = kind === "weapon" ? 2000 : 1000;
  const enhCost = totalEnh > 0 ? totalEnh * totalEnh * enhMult : 0;
  const matEnhSurcharge = kind === "weapon" && totalEnh > 0 && mat ? mat.weaponEnchantmentSurchargeGp : 0;

  return basePrice + matBaseCost + mwkCost + enhCost + modFlatGpTotal + matEnhSurcharge;
}

describe("Materials & Enchantments Catalog Upgrades (RAW Pricing, CL, Aura, Craft Cost)", () => {
  it("populates casterLevel, auraSchool, roleCategory, summary, and honest provenance on every enchantment", () => {
    for (const def of Object.values(WEAPON_ENCHANTMENTS)) {
      expect(def.original_book_verified).toBe(false);
      expect(def.casterLevel).toBeGreaterThanOrEqual(1);
      expect(def.auraSchool.length).toBeGreaterThanOrEqual(3);
      expect(def.summary.trim().length).toBeGreaterThan(5);
      expect(["elemental", "alignment", "combat-crit", "defense-saves", "utility"]).toContain(def.roleCategory);
    }

    for (const def of Object.values(ARMOR_SHIELD_ENCHANTMENTS)) {
      expect(def.original_book_verified).toBe(false);
      expect(def.casterLevel).toBeGreaterThanOrEqual(1);
      expect(def.auraSchool.length).toBeGreaterThanOrEqual(3);
      expect(def.summary.trim().length).toBeGreaterThan(5);
      expect(["elemental", "alignment", "combat-crit", "defense-saves", "utility"]).toContain(def.roleCategory);
    }
  });

  it("computes core PF1e mundane special-material base costs accurately (Mithral, Adamantine, Cold Iron, Alchemical Silver, Darkwood, Dragonhide)", () => {
    // Mithral armor: +1k / +4k / +9k (masterwork included), weapon: +500 gp/lb
    expect(SPECIAL_MATERIALS.mithral.armorCostGpByCategory).toEqual({ light: 1000, medium: 4000, heavy: 9000 });
    expect(SPECIAL_MATERIALS.mithral.weaponCostPerLbGp).toBe(500);
    const mithralSword = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 0,
      specialAbilityIds: [],
      basePriceGp: 15,
      baseWeightLb: 4,
      materialId: "mithral",
    });
    expect(mithralSword.materialBaseCostGp).toBe(2000);
    expect(mithralSword.masterworkCostGp).toBe(0);
    expect(mithralSword.mundaneCostGp).toBe(2015);
    expect(mithralSword.marketPriceGp).toBe(2015);
    expect(mithralSword.craftCostGp).toBe(2015);

    // Adamantine armor: +5k / +10k / +15k, weapon: +3k (masterwork included)
    expect(SPECIAL_MATERIALS.adamantine.armorCostGpByCategory).toEqual({ light: 5000, medium: 10000, heavy: 15000 });
    expect(SPECIAL_MATERIALS.adamantine.weaponFlatCostGp).toBe(3000);
    const adamantineFullPlate = evaluateEnchantmentBudget({
      kind: "armor",
      armorCategory: "heavy",
      baseEnhancement: 0,
      specialAbilityIds: [],
      basePriceGp: 1500,
      materialId: "adamantine",
    });
    expect(adamantineFullPlate.materialBaseCostGp).toBe(15000);
    expect(adamantineFullPlate.mundaneCostGp).toBe(16500);

    // Alchemical Silver: +20 light / +90 1h / +180 2h
    const silver1h = evaluateEnchantmentBudget({
      kind: "weapon",
      weaponHandedness: "1h",
      baseEnhancement: 0,
      specialAbilityIds: [],
      basePriceGp: 15,
      materialId: "alchemicalSilver",
    });
    expect(silver1h.materialBaseCostGp).toBe(90);
    expect(silver1h.mundaneCostGp).toBe(105);

    const silver2h = evaluateEnchantmentBudget({
      kind: "weapon",
      weaponHandedness: "2h",
      baseEnhancement: 0,
      specialAbilityIds: [],
      basePriceGp: 50,
      materialId: "alchemicalSilver",
    });
    expect(silver2h.materialBaseCostGp).toBe(180);
    expect(silver2h.mundaneCostGp).toBe(230);

    // Darkwood Heavy Wooden Shield (CRB p. 154: 7 base + 150 mwk + 10 lb * 10 = 257 gp)
    const darkwoodShield = evaluateEnchantmentBudget({
      kind: "shield",
      baseEnhancement: 0,
      specialAbilityIds: [],
      basePriceGp: 7,
      baseWeightLb: 10,
      materialId: "darkwood",
    });
    expect(darkwoodShield.materialBaseCostGp).toBe(250);
    expect(darkwoodShield.masterworkCostGp).toBe(0);
    expect(darkwoodShield.mundaneCostGp).toBe(257);

    // Dragonhide Full Plate (CRB p. 154: 2 * (1500 + 150) = 3300 gp)
    const dragonhidePlate = evaluateEnchantmentBudget({
      kind: "armor",
      armorCategory: "heavy",
      baseEnhancement: 0,
      specialAbilityIds: [],
      basePriceGp: 1500,
      materialId: "dragonhide",
    });
    expect(dragonhidePlate.materialBaseCostGp).toBe(1800);
    expect(dragonhidePlate.masterworkCostGp).toBe(0);
    expect(dragonhidePlate.mundaneCostGp).toBe(3300);
  });

  it("computes +3 Mithral Breastplate of Light Fortification, Glamered (Flat gp + Bonus-Equivalent + Mithral + CL/Aura/Craft Cost)", () => {
    const res = evaluateEnchantmentBudget({
      kind: "armor",
      armorCategory: "medium",
      baseEnhancement: 3,
      specialAbilityIds: ["fortificationLight", "glamered"],
      basePriceGp: 200,
      baseWeightLb: 30,
      materialId: "mithral",
    });

    expect(res.legal).toBe(true);
    expect(res.totalEffectiveBonus).toBe(4);
    expect(res.basePriceGp).toBe(200);
    expect(res.materialBaseCostGp).toBe(4000);
    expect(res.masterworkCostGp).toBe(0);
    expect(res.mundaneCostGp).toBe(4200);
    expect(res.enhancementCostGp).toBe(16000);
    expect(res.flatAbilityCostGp).toBe(2700);
    expect(res.marketPriceGp).toBe(22900);
    // CRB p. 549: 4200 + floor((16000 + 2700) / 2) = 4200 + 9350 = 13550 gp
    expect(res.craftCostGp).toBe(13550);
    // CRB p. 462: max(3 * 3 = 9, Fortification Light CL 13, Glamered CL 10) = 13 -> Strong Abjuration
    expect(res.casterLevel).toBe(13);
    expect(res.auraStrength).toBe("strong");
    expect(res.auraSchool).toBe("abj");
    expect(formatAuraLabel(res.auraStrength, res.auraSchool)).toBe("Strong Abjuration");
  });

  it("computes Cold Iron 2x base + 2,000 gp enchantment surcharge + RAW Craft Cost (CRB p. 549)", () => {
    const res = evaluateEnchantmentBudget({
      kind: "weapon",
      baseEnhancement: 1,
      specialAbilityIds: ["bane"],
      basePriceGp: 15,
      baseWeightLb: 4,
      materialId: "coldIron",
      damageTypes: ["slashing"],
    });

    expect(res.legal).toBe(true);
    expect(res.totalEffectiveBonus).toBe(2);
    expect(res.basePriceGp).toBe(15);
    expect(res.materialBaseCostGp).toBe(15); // 2x base = 30 gp -> +15 gp delta
    expect(res.masterworkCostGp).toBe(300);
    expect(res.mundaneCostGp).toBe(330);
    expect(res.enhancementCostGp).toBe(8000);
    expect(res.materialSurchargeGp).toBe(2000);
    expect(res.marketPriceGp).toBe(10330);
    // CRB p. 549: mundane (330) + floor((8000 + 2000) / 2) = 330 + 5000 = 5330 gp
    expect(res.craftCostGp).toBe(5330);
    // CL = max(3 * 1 = 3, Bane CL 8) = 8 -> Moderate Conjuration
    expect(res.casterLevel).toBe(8);
    expect(res.auraStrength).toBe("moderate");
    expect(res.auraSchool).toBe("con");
    expect(formatAuraLabel(res.auraStrength, res.auraSchool)).toBe("Moderate Conjuration");
  });

  it("maps Detect Magic aura strength thresholds accurately", () => {
    expect(getAuraStrengthFromCasterLevel(0)).toBe("none");
    expect(getAuraStrengthFromCasterLevel(1)).toBe("faint");
    expect(getAuraStrengthFromCasterLevel(5)).toBe("faint");
    expect(getAuraStrengthFromCasterLevel(6)).toBe("moderate");
    expect(getAuraStrengthFromCasterLevel(11)).toBe("moderate");
    expect(getAuraStrengthFromCasterLevel(12)).toBe("strong");
    expect(getAuraStrengthFromCasterLevel(20)).toBe("strong");
    expect(getAuraStrengthFromCasterLevel(21)).toBe("overwhelming");
  });
});

describe("Magic Item Forge Controller — Quality Stepper, Guards, & Materials Catalog", () => {
  it("enforces +1 enhancement guard before adding special abilities and +10 effective bonus cap", () => {
    let state = createInitialForgeState(makeWeaponItem());
    expect(state.quality).toBe("mundane");
    expect(evaluateForgeState(state).canAddSpecialAbilities).toBe(false);

    // Mundane cannot add Flaming
    const atMundane = addSpecialAbility(state, "flaming");
    expect(atMundane.changed).toBe(false);
    expect(atMundane.error).toContain("+1 enhancement");

    // Masterwork still cannot add Flaming
    state = setForgeQuality(state, "masterwork");
    const atMwk = addSpecialAbility(state, "flaming");
    expect(atMwk.changed).toBe(false);
    expect(atMwk.error).toContain("+1 enhancement");

    // +5 enhancement allows Vorpal (+5) -> +10 exact cap
    state = setForgeQuality(state, 5);
    expect(getEnhancementDrBypassMilestones(5)).toEqual([
      "magic",
      "coldIron",
      "alchemicalSilver",
      "adamantine",
      "alignment",
    ]);
    const addVorpal = addSpecialAbility(state, "vorpal");
    expect(addVorpal.changed).toBe(true);
    state = addVorpal.state;
    expect(evaluateForgeState(state).budget.totalEffectiveBonus).toBe(10);
    expect(evaluateForgeState(state).remainingBonusBudget).toBe(0);

    // Adding Flaming (+1) at +10/10 is rejected for exceeding +10 cap
    const overCap = addSpecialAbility(state, "flaming");
    expect(overCap.changed).toBe(false);
    expect(overCap.error).toContain("+10");

    // Flat-gp ability (Impervious, +0 eq, +3,000 gp) is still legal at +10/10!
    const addImpervious = addSpecialAbility(state, "impervious");
    expect(addImpervious.changed).toBe(true);
    expect(evaluateForgeState(addImpervious.state).budget.totalEffectiveBonus).toBe(10);
    expect(evaluateForgeState(addImpervious.state).budget.flatAbilityCostGp).toBe(3000);
  });

  it("groups Special Materials into Standard, Common Special, Exotic & Primitive, excludes magic/epic, and preserves unknown registry materials", () => {
    const weaponGroups = getGroupedMaterialsForForge("weapon");
    expect(weaponGroups.map((g) => g.label)).toEqual([
      "Standard",
      "Common Special",
      "Exotic & Primitive",
    ]);

    const allWeaponIds = weaponGroups.flatMap((g) => g.options.map((o) => o.id));
    expect(allWeaponIds).not.toContain("magic");
    expect(allWeaponIds).not.toContain("epic");
    expect(allWeaponIds).toContain("mithral");
    expect(allWeaponIds).toContain("adamantine");
    expect(allWeaponIds).toContain("coldIron");
    expect(allWeaponIds).toContain("alchemicalSilver");
    expect(allWeaponIds).not.toContain("dragonhide");

    const shieldGroups = getGroupedMaterialsForForge("shield");
    const allShieldIds = shieldGroups.flatMap((g) => g.options.map((o) => o.id));
    expect(allShieldIds).not.toContain("adamantine"); // CRB p. 154: no adamantine shields
    expect(allShieldIds).not.toContain("alchemicalSilver");
    expect(allShieldIds).toContain("darkwood");
    expect(allShieldIds).toContain("mithral");

    // Preserve unknown custom pf1.registry.materials entry
    const customGroups = getGroupedMaterialsForForge("weapon", "homebrewStarsteel");
    const customOpt = customGroups.flatMap((g) => g.options).find((o) => o.id === "homebrewStarsteel");
    expect(customOpt).toBeDefined();
    expect(customOpt?.isCustomRegistry).toBe(true);

    // Zero clutter: standard materials produce null impact summary; special materials produce 1-line summary
    expect(getMaterialImpactSummary("steel", { kind: "weapon" })).toBeNull();
    expect(getMaterialImpactSummary(null, { kind: "armor", armorCategory: "medium" })).toBeNull();
    expect(getMaterialImpactSummary("mithral", { kind: "armor", armorCategory: "medium" })).toContain("ACP -3");
    expect(getMaterialImpactSummary("coldIron", { kind: "weapon" })).toContain("2,000 gp");
  });

  it("upgrades mundane to masterwork automatically when picking masterwork-included materials and flags double weapons", () => {
    const doubleSword = makeWeaponItem({
      system: {
        subType: "exotic",
        weaponSubtype: "2h",
        price: { base: 100, unit: "gp" },
        weight: { value: 10 },
        properties: ["dbl"],
        damageTypes: ["slashing"],
      },
    });
    let state = createInitialForgeState(doubleSword);
    expect(state.quality).toBe("mundane");
    expect(evaluateForgeState(state).doubleWeaponWarning).toContain("Double weapons");

    state = setForgeMaterial(state, "mithral");
    expect(state.quality).toBe("masterwork");
  });
});

describe("Magic Item Forge Controller — Hybrid Special Abilities Picker & tierGroup Swaps", () => {
  it("performs one-click tierGroup upgrades/swaps (Flaming -> Flaming Burst even at +9/10, Light -> Moderate Fortification, Energy Resistance choice carry-over)", () => {
    // Weapon: +4 Flaming Holy Shocking? Let's test +4 + Flaming (+1) + Brilliant Energy (+4) = +9/10
    let wState = createInitialForgeState(makeWeaponItem());
    wState = setForgeQuality(wState, 4);
    wState = addSpecialAbility(wState, "flaming").state;
    wState = addSpecialAbility(wState, "brilliantEnergy").state;
    expect(evaluateForgeState(wState).budget.totalEffectiveBonus).toBe(9);

    // Picker annotates Flaming Burst as "Upgrades Flaming" with netBonusDelta === +1 (NOT over budget!)
    const picker = filterSpecialAbilities(wState, { search: "flaming burst" });
    expect(picker.items).toHaveLength(1);
    const fbRow = picker.items[0]!;
    expect(fbRow.statusKind).toBe("upgrades");
    expect(fbRow.statusLabel).toBe("Upgrades Flaming");
    expect(fbRow.tierSwapTargetId).toBe("flaming");
    expect(fbRow.netBonusDelta).toBe(1);
    expect(fbRow.overBudget).toBe(false);
    expect(fbRow.selectable).toBe(true);

    // One-click add replaces Flaming with Flaming Burst directly at +10/10!
    const swapRes = addSpecialAbility(wState, "flamingBurst");
    expect(swapRes.changed).toBe(true);
    expect(swapRes.replacedAbilityId).toBe("flaming");
    expect(swapRes.state.specialAbilityIds).toEqual(["flamingBurst", "brilliantEnergy"]);
    expect(evaluateForgeState(swapRes.state).budget.totalEffectiveBonus).toBe(10);

    // Armor: Light Fortification -> Moderate Fortification one-click swap
    let aState = createInitialForgeState(makeBreastplateItem());
    aState = setForgeQuality(aState, 3);
    aState = addSpecialAbility(aState, "fortificationLight").state;
    const modPicker = filterSpecialAbilities(aState, { search: "moderate" });
    expect(modPicker.items[0]?.statusKind).toBe("upgrades");
    expect(modPicker.items[0]?.statusLabel).toBe("Upgrades Fortification (Light)");

    const fortSwap = addSpecialAbility(aState, "fortificationModerate");
    expect(fortSwap.changed).toBe(true);
    expect(fortSwap.replacedAbilityId).toBe("fortificationLight");
    expect(fortSwap.state.specialAbilityIds).toEqual(["fortificationModerate"]);

    // Energy Resistance choice carry-over on upgrade
    let erState = addSpecialAbility(aState, "energyResistanceMinor", "cold").state;
    expect(erState.abilityChoices.energyResistanceMinor).toBe("cold");
    const erUpgrade = addSpecialAbility(erState, "energyResistanceImproved");
    expect(erUpgrade.changed).toBe(true);
    expect(erUpgrade.replacedAbilityId).toBe("energyResistanceMinor");
    expect(erUpgrade.state.abilityChoices.energyResistanceImproved).toBe("cold");
    expect(erUpgrade.state.abilityChoices.energyResistanceMinor).toBeUndefined();
  });

  it("filters by cost tier, search text, role groups, alignment conflicts, and showIncompatible toggle", () => {
    // Bludgeoning two-handed melee weapon (Greatclub)
    const greatclub = makeWeaponItem({
      name: "Greatclub",
      system: {
        subType: "martial",
        weaponSubtype: "2h",
        enh: 1,
        masterwork: true,
        price: { base: 5, unit: "gp" },
        weight: { value: 8 },
        damageTypes: ["bludgeoning"],
        properties: [],
      },
    });
    let state = createInitialForgeState(greatclub);
    state = addSpecialAbility(state, "holy").state;

    // Default showIncompatible: false hides Keen, Vorpal (slashing/piercing), Agile (finesseable), Seeking & Adaptive (ranged)
    const defaultPicker = filterSpecialAbilities(state);
    expect(defaultPicker.hiddenIncompatibleCount).toBeGreaterThanOrEqual(5);
    const defaultIds = defaultPicker.items.map((r) => r.id);
    expect(defaultIds).not.toContain("keen");
    expect(defaultIds).not.toContain("vorpal");
    expect(defaultIds).not.toContain("agile");
    expect(defaultIds).not.toContain("seeking");
    expect(defaultIds).not.toContain("adaptive");

    // Role grouping is non-empty and properly ordered
    expect(defaultPicker.groups.map((g) => g.roleCategory)).toEqual([
      "elemental",
      "alignment",
      "combat-crit",
      "defense-saves",
      "utility",
    ]);

    // Unholy shows conflict with Holy and is blocked
    const unholyRow = defaultPicker.items.find((r) => r.id === "unholy");
    expect(unholyRow?.statusKind).toBe("conflicts");
    expect(unholyRow?.statusLabel).toBe("Conflicts with Holy");
    expect(unholyRow?.selectable).toBe(false);
    expect(addSpecialAbility(state, "unholy").changed).toBe(false);

    // showIncompatible: true reveals hidden abilities with incompatibility reasons
    const allPicker = filterSpecialAbilities(state, { showIncompatible: true });
    expect(allPicker.hiddenIncompatibleCount).toBe(0);
    const vorpalRow = allPicker.items.find((r) => r.id === "vorpal");
    expect(vorpalRow?.compatible).toBe(false);
    expect(vorpalRow?.statusKind).toBe("incompatible");
    expect(vorpalRow?.selectable).toBe(false);

    // Cost tier filtering on armor (Flat gp includes Glamered, Comfort, Shadow*, Slick*, Energy Resistance*, Determination)
    let armorState = createInitialForgeState(makeBreastplateItem());
    armorState = setForgeQuality(armorState, 1);
    const flatArmor = filterSpecialAbilities(armorState, { costTier: "flat" });
    expect(flatArmor.items.length).toBe(12);
    expect(flatArmor.items.every((r) => r.equivalentBonus === 0 && r.flatPriceGp > 0)).toBe(true);

    // Brawling is hidden on medium armor unless showIncompatible is true
    expect(filterSpecialAbilities(armorState, { search: "brawling" }).items).toHaveLength(0);
    expect(filterSpecialAbilities(armorState, { search: "brawling", showIncompatible: true }).items[0]?.compatible).toBe(false);
  });
});

describe("Magic Item Forge Controller — Single-Source-of-Truth Updates & Rule Schema Validity", () => {
  it("validates 100% of emitted forge:* rules across all 30 weapon and 26 armor/shield abilities via validateRuleElement()", () => {
    const failures: string[] = [];

    for (const id of Object.keys(WEAPON_ENCHANTMENTS) as WeaponEnchantmentId[]) {
      const rules = buildForgeAbilityRules("weapon", id, { bane: "dragon" }, { baseEnhancement: 3 });
      expect(rules.length).toBeGreaterThanOrEqual(1);
      for (const rule of rules) {
        expect(rule.id?.startsWith("forge:")).toBe(true);
        expect(rule.sourceTag?.startsWith("forge:")).toBe(true);
        const res = validateRuleElement(rule);
        if (!res.valid) {
          failures.push(`weapon:${id} (${rule.id}): ${res.errors.join("; ")}`);
        }
      }
    }

    for (const id of Object.keys(ARMOR_SHIELD_ENCHANTMENTS) as ArmorShieldEnchantmentId[]) {
      const kind = ARMOR_SHIELD_ENCHANTMENTS[id].allowedOn.armor ? "armor" : "shield";
      const rules = buildForgeAbilityRules(kind, id, { [id]: "electricity" });
      expect(rules.length).toBeGreaterThanOrEqual(1);
      for (const rule of rules) {
        expect(rule.id?.startsWith("forge:")).toBe(true);
        expect(rule.sourceTag?.startsWith("forge:")).toBe(true);
        const res = validateRuleElement(rule);
        if (!res.valid) {
          failures.push(`${kind}:${id} (${rule.id}): ${res.errors.join("; ")}`);
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it("writes single-source-of-truth updates without double-charging PhysicalItemModel.getValue() or duplicating native enhancement bonuses", () => {
    const userRule: PF1RuleElementSource = {
      key: "FlatModifier",
      id: "user:custom-sacred-will",
      sourceTag: "user:custom-sacred-will",
      label: "Custom Relic Blessing (+1 sacred Will)",
      selector: "will",
      value: 1,
      bonusType: "sacred",
    };
    const staleForgeRule: PF1RuleElementSource = {
      key: "FlatModifier",
      id: "forge:armor:shadow:stealth",
      sourceTag: "forge:armor:shadow",
      label: "Stale Shadow Rule",
      selector: "skill:ste",
      value: 5,
      bonusType: "competence",
    };

    const currentBreastplate = makeBreastplateItem({
      system: {
        subType: "armor",
        equipmentSubtype: "mediumArmor",
        masterwork: false,
        price: { base: 200, unit: "gp" },
        weight: { value: 30 },
        armor: {
          value: 6,
          dex: 3,
          acp: 4,
          enh: 1,
          material: { base: { value: "steel" }, normal: { value: "" }, addon: [] },
        },
        mods: {
          forge_shadow: { type: "magic", name: "Shadow", price: { enh: 0, value: 3750, unit: "gp" } },
          user_custom_mod: { type: "basic", name: "Gold Inlay", price: { value: 50, unit: "gp" } },
        },
        rules: [userRule, staleForgeRule],
      },
    });

    let state = createInitialForgeState(currentBreastplate);
    state = setForgeMaterial(state, "mithral");
    state = setForgeQuality(state, 3);
    state = addSpecialAbility(state, "fortificationLight").state;
    state = addSpecialAbility(state, "glamered").state;

    const result = buildForgeItemUpdate(state, currentBreastplate);
    const { updateData, emittedForgeRules, mergedRules } = result;

    // Native armor fields updated directly
    expect(updateData["system.armor.enh"]).toBe(3);
    expect(updateData["system.masterwork"]).toBe(true);
    expect(updateData["system.armor.material.normal.value"]).toBe("mithral");
    expect(updateData["system.cl"]).toBe(13);
    expect(updateData["system.aura.school"]).toBe("abj");

    // NEVER write computed marketPriceGp (22,900) into system.price.base!
    expect(updateData["system.price.base"]).toBeUndefined();

    // Synced MagicQuality mods: adds forge_fortificationLight & forge_glamered, removes stale forge_shadow, preserves user_custom_mod
    expect(updateData["system.mods.forge_fortificationLight"]).toEqual({
      type: "magic",
      name: "Fortification (Light)",
      price: { enh: 1, value: 0, unit: "gp" },
    });
    expect(updateData["system.mods.forge_glamered"]).toEqual({
      type: "magic",
      name: "Glamered",
      price: { enh: 0, value: 2700, unit: "gp" },
    });
    expect(updateData["system.mods.-=forge_shadow"]).toBeNull();
    expect(updateData["system.mods.-=user_custom_mod"]).toBeUndefined();

    // Simulate PhysicalItemModel.getValue(): exact 22,900 gp match (zero double-charging!)
    const simulatedGetValue = simulateNativePhysicalItemGetValueGp({
      kind: "armor",
      basePriceGp: 200,
      baseWeightLb: 30,
      armorCategory: "medium",
      updateData,
    });
    expect(simulatedGetValue).toBe(22900);
    expect(simulatedGetValue).toBe(result.evaluation.budget.marketPriceGp);

    // Rules: preserves user rule, drops stale forge rule, NEVER emits native armorEnhancement AC FlatModifier
    expect(mergedRules.some((r) => r.id === "user:custom-sacred-will")).toBe(true);
    expect(mergedRules.some((r) => r.id === "forge:armor:shadow:stealth")).toBe(false);
    expect(
      emittedForgeRules.some(
        (r) => r.key === "FlatModifier" && (r.bonusType === "armorEnhancement" || r.bonusType === "shieldEnhancement"),
      ),
    ).toBe(false);

    // Structured defense flags stay in sync for extractArmorEnchantmentsAndMaterial
    expect(updateData["flags.pf1-next.fortificationPercent"]).toBe(25);
    expect(updateData["flags.pf1-next.enchantments"]).toEqual(["fortificationLight", "glamered"]);
  });

  it("handles weapon Cold Iron + Bane choice, manual Price Override lock, custom registry materials, and Alchemical Silver addon switching", () => {
    const sword = makeWeaponItem();
    let state: MagicItemForgeState = createInitialForgeState(sword);
    state = setForgeMaterial(state, "coldIron");
    state = setForgeQuality(state, 1);
    state = addSpecialAbility(state, "bane", "undead").state;
    state = setAbilityChoice(state, "bane", "outsider:evil");

    const coldIronRes = buildForgeItemUpdate(state, sword);
    expect(coldIronRes.updateData["system.enh"]).toBe(1);
    expect(coldIronRes.updateData["system.masterwork"]).toBe(true);
    expect(coldIronRes.updateData["system.material.normal.value"]).toBe("coldIron");
    expect(coldIronRes.updateData["system.price.base"]).toBeUndefined(); // stays 15 gp!

    // Native getValue simulation matches RAW marketPriceGp (10,330 gp) with zero double-charging
    const simulatedWeaponValue = simulateNativePhysicalItemGetValueGp({
      kind: "weapon",
      basePriceGp: 15,
      baseWeightLb: 4,
      weaponHandedness: "1h",
      updateData: coldIronRes.updateData,
    });
    expect(simulatedWeaponValue).toBe(10330);

    // Bane choice stored in flags.pf1-next.forge and reflected in emitted forge:* rules
    const forgeFlag = coldIronRes.updateData["flags.pf1-next.forge"] as {
      choices: Record<string, string>;
      abilityIds: string[];
      priceOverride: { locked: boolean; marketPriceGp: number | null };
    };
    expect(forgeFlag.abilityIds).toEqual(["bane"]);
    expect(forgeFlag.choices).toEqual({ bane: "outsider:evil" });
    expect(coldIronRes.emittedForgeRules.some((r) => r.label?.includes("Outsiders (Evil)"))).toBe(true);
    // Never emits a native +1 weapon enhancement FlatModifier
    expect(
      coldIronRes.emittedForgeRules.some(
        (r) => r.key === "FlatModifier" && r.bonusType === "enhancement",
      ),
    ).toBe(false);

    // Price override lock preserves custom price without mutating system.price.base
    const overridden = setPriceOverride(state, true, 12500);
    expect(evaluateForgeState(overridden).displayMarketPriceGp).toBe(12500);
    const overrideUpdate = buildForgeItemUpdate(overridden, sword);
    expect(overrideUpdate.updateData["system.price.base"]).toBeUndefined();
    expect((overrideUpdate.updateData["flags.pf1-next.forge"] as { priceOverride: unknown }).priceOverride).toEqual({
      locked: true,
      marketPriceGp: 12500,
    });

    // Preserves unknown custom registry material across hydrate -> update
    const customMatItem = makeWeaponItem({
      system: {
        subType: "martial",
        weaponSubtype: "1h",
        price: { base: 15, unit: "gp" },
        weight: { value: 4 },
        material: { normal: { value: "homebrewStarsteel" }, addon: [] },
      },
    });
    const customState = setForgeQuality(createInitialForgeState(customMatItem), 2);
    expect(evaluateForgeState(customState).isCustomRegistryMaterial).toBe(true);
    expect(evaluateForgeState(customState).budget.legal).toBe(true);
    const customUpdate = buildForgeItemUpdate(customState, customMatItem);
    expect(customUpdate.updateData["system.material.normal.value"]).toBe("homebrewStarsteel");

    // Alchemical Silver writes to addon array and cleanly removes itself when switching back to steel
    let silverState = setForgeMaterial(createInitialForgeState(sword), "alchemicalSilver");
    const silverUpdate = buildForgeItemUpdate(silverState, sword);
    expect(silverUpdate.updateData["system.material.addon"]).toEqual(["alchemicalSilver"]);

    const silverItem = makeWeaponItem({
      system: {
        subType: "martial",
        weaponSubtype: "1h",
        price: { base: 15, unit: "gp" },
        weight: { value: 4 },
        material: { normal: { value: "" }, addon: ["alchemicalSilver"] },
      },
    });
    const hydratedSilver = createInitialForgeState(silverItem);
    expect(hydratedSilver.materialId).toBe("alchemicalSilver");
    const backToSteel = setForgeMaterial(hydratedSilver, "steel");
    const steelUpdate = buildForgeItemUpdate(backToSteel, silverItem);
    expect(steelUpdate.updateData["system.material.normal.value"]).toBe("steel");
    expect(steelUpdate.updateData["system.material.addon"]).toEqual([]);

    // Removing ability deletes forge_* mod and choice
    const removed = removeSpecialAbility(state, "bane");
    expect(removed.changed).toBe(true);
    expect(removed.state.specialAbilityIds).toEqual([]);
    expect(removed.state.abilityChoices).toEqual({});
  });

  it("supports shield forging cleanly (Darkwood +1 Bashing Shield)", () => {
    const shield = makeShieldItem();
    let state = createInitialForgeState(shield);
    state = setForgeMaterial(state, "darkwood");
    state = setForgeQuality(state, 1);
    const addBashing = addSpecialAbility(state, "bashing");
    expect(addBashing.changed).toBe(true);
    state = addBashing.state;

    // Invulnerability (armor-only) is rejected on shield
    expect(addSpecialAbility(state, "invulnerability").changed).toBe(false);

    const evalView = evaluateForgeState(state);
    // 7 base + 250 darkwood (150 mwk + 100 weight) = 257 mundane; +2 eff = 4000 magic -> 4257 market, 2257 craft
    expect(evalView.budget.mundaneCostGp).toBe(257);
    expect(evalView.budget.marketPriceGp).toBe(4257);
    expect(evalView.budget.craftCostGp).toBe(2257);
    expect(evalView.budget.casterLevel).toBe(8);
    expect(evalView.auraLabel).toBe("Moderate Transmutation");
  });

  it("emits scope:'this-item' on weapon DamageDice and weapon attack/damage FlatModifier rules, enhancementDelta:2 on bane/furious, and category:'weapon-extra' on bane/vicious/merciful", () => {
    for (const id of Object.keys(WEAPON_ENCHANTMENTS) as WeaponEnchantmentId[]) {
      const rules = buildForgeAbilityRules("weapon", id, { bane: "undead" }, { baseEnhancement: 2 });
      for (const rule of rules) {
        if (rule.key === "DamageDice") {
          expect(rule.scope, `weapon:${id} DamageDice must emit scope:'this-item'`).toBe("this-item");
        }
        if (rule.key === "FlatModifier") {
          if (id === "courageous") {
            // Courageous grants a saving throw bonus while wielding the weapon (actor-scoped)
            expect(rule.scope).not.toBe("this-item");
          } else {
            expect(rule.scope, `weapon:${id} FlatModifier must emit scope:'this-item'`).toBe("this-item");
          }
        }
      }
    }

    const baneRules = buildForgeAbilityRules("weapon", "bane", { bane: "undead" }, { baseEnhancement: 1 });
    const baneEnh = baneRules.find((r) => r.key === "FlatModifier");
    const baneDmg = baneRules.find((r) => r.key === "DamageDice");
    expect(baneEnh?.key === "FlatModifier" && baneEnh.enhancementDelta).toBe(2);
    expect(baneEnh?.key === "FlatModifier" && baneEnh.scope).toBe("this-item");
    expect(baneDmg?.key === "DamageDice" && baneDmg.category).toBe("weapon-extra");
    expect(baneDmg?.key === "DamageDice" && baneDmg.scope).toBe("this-item");

    const furiousRules = buildForgeAbilityRules("weapon", "furious", {}, { baseEnhancement: 1 });
    const furiousEnh = furiousRules.find((r) => r.key === "FlatModifier");
    expect(furiousEnh?.key === "FlatModifier" && furiousEnh.enhancementDelta).toBe(2);
    expect(furiousEnh?.key === "FlatModifier" && furiousEnh.scope).toBe("this-item");

    const viciousDmg = buildForgeAbilityRules("weapon", "vicious").find((r) => r.key === "DamageDice");
    expect(viciousDmg?.key === "DamageDice" && viciousDmg.category).toBe("weapon-extra");
    expect(viciousDmg?.key === "DamageDice" && viciousDmg.scope).toBe("this-item");

    const mercifulDmg = buildForgeAbilityRules("weapon", "merciful").find((r) => r.key === "DamageDice");
    expect(mercifulDmg?.key === "DamageDice" && mercifulDmg.category).toBe("weapon-extra");
    expect(mercifulDmg?.key === "DamageDice" && mercifulDmg.scope).toBe("this-item");

    // End-to-end weapon isolation: Forged Bane sword does not bleed onto offhand dagger
    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare({
      actorId: "actor-forge-scope",
      rulesetVariant: "paizo_1pp",
      bab: 5,
      baseAbilities: { str: 14 },
      rules: [],
      baseRollContext: { options: new Set(["target:bane-matched"]), values: new Map() },
      items: [
        {
          id: "wpn-forged-bane",
          name: "+1 Undead-Bane Longsword",
          type: "weapon",
          enabled: true,
          rules: baneRules,
        },
        {
          id: "wpn-offhand-dagger",
          name: "Offhand Dagger",
          type: "weapon",
          enabled: true,
          rules: [],
        },
      ],
    });
    const swordAtk = pipeline.evaluateRollContext(prepared, "melee-attack", ["item:id:wpn-forged-bane"]);
    expect(swordAtk.domainDelta).toBe(2);
    const swordDmg = pipeline.evaluateRollContext(prepared, "melee-damage", ["item:id:wpn-forged-bane"]);
    expect(swordDmg.damageDice.extraDice).toHaveLength(1);
    expect(swordDmg.damageDice.extraDice[0]?.category).toBe("weapon-extra");

    const daggerAtk = pipeline.evaluateRollContext(prepared, "melee-attack", ["item:id:wpn-offhand-dagger"]);
    expect(daggerAtk.domainDelta).toBe(0);
    const daggerDmg = pipeline.evaluateRollContext(prepared, "melee-damage", ["item:id:wpn-offhand-dagger"]);
    expect(daggerDmg.damageDice.extraDice).toHaveLength(0);
  });
});
