import { describe, expect, it } from "vitest";

import {
  BonusLedger,
  PolymorphEngine,
  evaluatePolymorphState,
  filterBonusEntriesForPolymorph,
  resolveSizeIncreaseSteps,
  type EquippedGearItem,
  type PolymorphFormRule,
} from "../../module/engine/index";

const BEAST_SHAPE_TIGER: PolymorphFormRule = {
  key: "PolymorphForm",
  id: "poly:beast-shape-2-tiger",
  subschoolTag: "beast-shape",
  formName: "Dire Tiger (Beast Shape II)",
  targetSize: "lg",
  abilityBonuses: { str: { value: 4, bonusType: "size" }, dex: { value: -2, bonusType: "size" } },
  naturalArmorBonus: 4,
  meldGearPolicy: "meld-all-non-constant",
  respectsWildArmorEnchant: true,
  suppressNonPolymorphSizeSpells: true,
};

const ALTER_SELF_HUMANOID: PolymorphFormRule = {
  key: "PolymorphForm",
  id: "poly:alter-self",
  subschoolTag: "alter-self",
  formName: "Alter Self (Small Humanoid)",
  targetSize: "sm",
  abilityBonuses: { dex: { value: 2, bonusType: "size" } },
  meldGearPolicy: "resize-keep-worn",
  respectsWildArmorEnchant: true,
  suppressNonPolymorphSizeSpells: true,
};

describe("PolymorphEngine — Melded Gear, Wild Armor & Size-Spell Suppression", () => {
  it("suppresses physical armor, shield, and activated items while retaining constant items (CRB p. 212)", () => {
    const gear: EquippedGearItem[] = [
      { id: "armor_plate", name: "+2 Dragonhide Full Plate", slot: "armor", activationMode: "constant", armorBonus: 9, enhancementBonus: 2 },
      { id: "shield_heavy", name: "+1 Heavy Wooden Shield", slot: "shield", activationMode: "constant", armorBonus: 2, enhancementBonus: 1 },
      { id: "boots_speed", name: "Boots of Speed", slot: "feet", activationMode: "activated" },
      { id: "cloak_res", name: "Cloak of Resistance +4", slot: "shoulders", activationMode: "constant" },
      { id: "ring_prot", name: "Ring of Protection +2", slot: "ring", activationMode: "constant" },
      { id: "headband_wis", name: "Headband of Inspired Wisdom +4", slot: "headband", activationMode: "constant" },
      { id: "mage_armor", name: "Mage Armor", slot: "armor", activationMode: "constant", isSpellEffect: true, armorBonus: 4 },
    ];

    const state = evaluatePolymorphState({
      baseSize: "med",
      forms: [BEAST_SHAPE_TIGER],
      gear,
    });

    expect(state.polymorphActive).toBe(true);
    expect(state.effectiveSize).toBe("lg");
    expect(state.polymorphSizeSteps).toBe(1);

    // Physical armor, shield, and Boots of Speed are melded and suppressed
    expect(state.suppressedItemIds.has("armor_plate")).toBe(true);
    expect(state.suppressedItemIds.has("shield_heavy")).toBe(true);
    expect(state.suppressedItemIds.has("boots_speed")).toBe(true);

    // Constant non-armor items (Cloak, Ring, Headband) and spell armor (Mage Armor) remain active!
    expect(state.retainedItemIds.has("cloak_res")).toBe(true);
    expect(state.retainedItemIds.has("ring_prot")).toBe(true);
    expect(state.retainedItemIds.has("headband_wis")).toBe(true);
    expect(state.retainedItemIds.has("mage_armor")).toBe(true);

    const bootsStatus = state.gearStatuses.find((g) => g.itemId === "boots_speed");
    expect(bootsStatus?.canActivate).toBe(false);
    expect(bootsStatus?.reason).toBe("melded-activated-item");
  });

  it("retains Wild armor AC along with actual ACP, ASF, and speed penalties during Wild Shape (FeatSchedule.lean:215)", () => {
    const engine = new PolymorphEngine();
    const state = engine.evaluate({
      baseSize: "med",
      forms: [BEAST_SHAPE_TIGER],
      gear: [
        {
          id: "wild_plate",
          name: "+1 Wild Dragonhide Breastplate",
          slot: "armor",
          activationMode: "constant",
          hasWildEnchant: true,
          armorBonus: 6,
          enhancementBonus: 1,
          armorCheckPenalty: -3,
          arcaneSpellFailure: 25,
          speedPenalty: 10,
        },
      ],
    });

    expect(state.retainedWildArmorIds.has("wild_plate")).toBe(true);
    expect(state.retainedItemIds.has("wild_plate")).toBe(true);
    const status = state.gearStatuses[0]!;
    expect(status.melded).toBe(true);
    expect(status.armorAcRetained).toBe(true);
    expect(status.armorCheckPenaltyApplies).toBe(true);
    expect(status.arcaneSpellFailureApplies).toBe(true);
    expect(status.speedPenaltyApplies).toBe(true);
    expect(status.effectiveArmorCheckPenalty).toBe(-3);
    expect(status.effectiveArcaneSpellFailure).toBe(25);
    expect(status.effectiveSpeedPenalty).toBe(10);
    expect(status.reason).toBe("wild-enchant-retains-ac");
  });

  it("resizes and retains gear under humanoid polymorph forms (Alter Self / Giant Form)", () => {
    const state = evaluatePolymorphState({
      baseSize: "med",
      forms: [ALTER_SELF_HUMANOID],
      gear: [
        { id: "chain_shirt", name: "+1 Mithral Chain Shirt", slot: "armor", activationMode: "constant" },
        { id: "boots_speed", name: "Boots of Speed", slot: "feet", activationMode: "activated" },
      ],
    });

    expect(state.effectiveSize).toBe("sm");
    expect(state.meldedItemIds.size).toBe(0);
    expect(state.suppressedItemIds.size).toBe(0);
    expect(state.gearStatuses.every((g) => g.active && g.reason === "resized-and-retained")).toBe(true);
  });

  it("suppresses Enlarge Person while polymorphed but preserves effective size increases (Strong Jaw / Impact)", () => {
    // CombatRules.lean `polymorph_suppresses_actual_keeps_effective`
    const steps = resolveSizeIncreaseSteps({
      polymorphActive: true,
      polymorphSteps: 1,
      actualSizeSpells: [1, 2],
      effectiveSizeEffects: [2, 1],
    });
    expect(steps).toEqual({ actualSteps: 1, effectiveSteps: 2, totalSteps: 3 });

    const state = evaluatePolymorphState({
      baseSize: "med",
      forms: [BEAST_SHAPE_TIGER],
      gear: [
        { id: "plate", name: "Full Plate", slot: "armor", activationMode: "constant" },
        { id: "cloak", name: "Cloak of Resistance +3", slot: "shoulders", activationMode: "constant" },
      ],
      sizeEffects: [
        { id: "enlarge", name: "Enlarge Person", sourceTag: "spell:enlarge_person", kind: "actual", sizeStepDelta: 1 },
        { id: "strong_jaw", name: "Strong Jaw", sourceTag: "spell:strong_jaw", kind: "effective", sizeStepDelta: 2 },
      ],
    });

    expect(state.suppressedSizeEffectIds.has("enlarge")).toBe(true);
    expect(state.suppressedSizeEffectIds.has("strong_jaw")).toBe(false);
    expect(state.totalEffectiveSizeIncreaseSteps).toBe(3);

    // Filter BonusLedger entries: Full Plate AC & Enlarge Person Str suppressed; Mage Armor & Cloak kept!
    const filtered = filterBonusEntriesForPolymorph(
      [
        { id: "plate", target: "ac", bonusType: "armor", value: 9, sourceTag: "item:full_plate" },
        { target: "ac", bonusType: "armor", value: 4, sourceTag: "spell:mage_armor", sourceLabel: "Mage Armor" },
        { id: "enlarge", target: "str", bonusType: "size", value: 2, sourceTag: "spell:enlarge_person" },
        { target: "str", bonusType: "size", value: 4, sourceTag: "poly:beast_shape_ii" },
        { id: "cloak", target: "allsaves", bonusType: "resistance", value: 3, sourceTag: "item:cloak_3" },
      ],
      state,
    );

    expect(filtered.suppressedEntries).toHaveLength(2);
    const ledger = new BonusLedger(filtered.activeEntries);
    expect(ledger.total("ac")).toBe(4);
    expect(ledger.total("str")).toBe(4);
    expect(ledger.total("will")).toBe(3);
  });
});
