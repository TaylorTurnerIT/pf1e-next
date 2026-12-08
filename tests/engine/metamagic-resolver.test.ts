import { describe, expect, it } from "vitest";

import {
  MetamagicResolver,
  checkSpellPerfectionPrerequisites,
  resolveMetamagic,
} from "../../module/engine/index";

describe("MetamagicResolver — Slot Level, Reducer Floor, Spell Perfection & Rods", () => {
  it("computes effective slot level and enforces the Magical Lineage + Wayang reducer floor", () => {
    // Fireball (L3) + Empower (+2) + Intensified (+1) = +3, reduced by Magical Lineage (-1) + Wayang (-1) = L4
    const res = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell", "Intensified Spell"],
      ownedMetamagicFeats: ["Empower Spell", "Intensified Spell"],
      hasMagicalLineage: true,
      hasWayangSpellhunter: true,
    });
    expect(res.legal).toBe(true);
    expect(res.rawMetamagicAdjustment).toBe(3);
    expect(res.backedTraitReducer).toBe(2);
    expect(res.effectiveSlotLevel).toBe(4);
    expect(res.reducerFloorHit).toBe(false);
    // Non-Heighten metamagic never increases Save DC level (CRB p. 113)
    expect(res.effectiveDcSpellLevel).toBe(3);

    // Shocking Grasp (L1) + Intensified (+1) with -2 traits MUST floor at L1 (never L0!)
    const floored = resolveMetamagic({
      spellName: "Shocking Grasp",
      baseSpellLevel: 1,
      appliedMetamagic: ["Intensified Spell"],
      ownedMetamagicFeats: ["Intensified Spell"],
      hasMagicalLineage: true,
      hasWayangSpellhunter: true,
    });
    expect(floored.legal).toBe(true);
    expect(floored.effectiveSlotLevel).toBe(1);
    expect(floored.reducerFloorHit).toBe(true);

    // Wayang Spellhunter rejects spells above 3rd level
    const wayangTooHigh = resolveMetamagic({
      spellName: "Cone of Cold",
      baseSpellLevel: 5,
      appliedMetamagic: ["Empower Spell"],
      ownedMetamagicFeats: ["Empower Spell"],
      hasWayangSpellhunter: true,
    });
    expect(wayangTooHigh.legal).toBe(false);
    expect(wayangTooHigh.violations.some((v) => v.code === "WAYANG_LEVEL_CAP_EXCEEDED")).toBe(true);
  });

  it("blocks duplicate metamagic on the same spell and enforces slot <= 9 & casting ability minimum", () => {
    const dup = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell", "empower"],
      ownedMetamagicFeats: ["Empower Spell"],
    });
    expect(dup.legal).toBe(false);
    expect(dup.violations.some((v) => v.code === "DUPLICATE_METAMAGIC")).toBe(true);

    // Fireball (3) + Quicken (4) + Maximize (3) = 10 > 9 -> ILLEGAL!
    const over9 = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Quicken Spell", "Maximize Spell"],
      ownedMetamagicFeats: ["Quicken Spell", "Maximize Spell"],
    });
    expect(over9.legal).toBe(false);
    expect(over9.effectiveSlotLevel).toBe(10);
    expect(over9.violations.some((v) => v.code === "EXCEEDS_MAX_SLOT_LEVEL")).toBe(true);

    // Casting L7 slot requires casting ability >= 17
    const lowInt = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Quicken Spell"],
      ownedMetamagicFeats: ["Quicken Spell"],
      castingAbilityScore: 16,
    });
    expect(lowInt.legal).toBe(false);
    expect(lowInt.violations.some((v) => v.code === "CASTING_ABILITY_TOO_LOW")).toBe(true);
  });

  it("enforces Spell Perfection prerequisites (Trap_104), free feat, and 2x feat bonus multiplier", () => {
    // Trap_104: 0 metamagic feats fails Spell Perfection prerequisite check
    const trap104 = checkSpellPerfectionPrerequisites({
      spellcraftRanks: 15,
      ownedMetamagicFeats: [],
    });
    expect(trap104.eligible).toBe(false);

    // Legal Spell Perfection on Fireball with 3 metamagic feats + 15 Spellcraft ranks:
    // Quicken (+4) applied for free, Empower (+2) paid -> slot L5!
    const resolver = new MetamagicResolver();
    const perfected = resolver.resolve({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Quicken Spell", "Empower Spell"],
      ownedMetamagicFeats: ["Quicken Spell", "Empower Spell", "Maximize Spell"],
      spellPerfection: {
        spellName: "Fireball",
        spellcraftRanks: 15,
        ownedMetamagicFeats: ["Quicken Spell", "Empower Spell", "Maximize Spell"],
      },
    });
    expect(perfected.legal).toBe(true);
    expect(perfected.spellPerfectionActive).toBe(true);
    expect(perfected.spellPerfectionFreeFeat).toBe("quicken spell");
    expect(perfected.spellPerfectionAdjustmentSaved).toBe(4);
    expect(perfected.perfectionFeatBonusMultiplier).toBe(2);
    expect(perfected.effectiveSlotLevel).toBe(5);
    expect(perfected.effectiveCastingTime).toBe("swift");
  });

  it("enforces Metamagic Rod ownership (Trap_128), tier level caps, charge limits, and max 1 rod per spell", () => {
    // Trap_128: Unbacked Empower Rod
    const trap128 = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell"],
      ownedMetamagicFeats: [],
      ownedRods: [],
      requestedRod: "Empower",
    });
    expect(trap128.legal).toBe(false);
    expect(trap128.violations.some((v) => v.code === "UNBACKED_ROD")).toBe(true);

    // Lesser Empower Rod covers L3 Fireball cleanly at L3 slot
    const lesserOk = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell"],
      ownedMetamagicFeats: [],
      ownedRods: [{ name: "Lesser Empower Metamagic Rod", metamagic: "Empower Spell", tier: "lesser", chargesRemaining: 3 }],
    });
    expect(lesserOk.legal).toBe(true);
    expect(lesserOk.rodCoveredMetamagic).toBe("empower spell");
    expect(lesserOk.effectiveSlotLevel).toBe(3);

    // Lesser rod CANNOT cover L4 Dimension Door
    const lesserTooHigh = resolveMetamagic({
      spellName: "Black Tentacles",
      baseSpellLevel: 4,
      appliedMetamagic: ["Empower Spell"],
      ownedMetamagicFeats: [],
      ownedRods: [{ name: "Lesser Empower Metamagic Rod", metamagic: "Empower Spell", tier: "lesser", chargesRemaining: 3 }],
    });
    expect(lesserTooHigh.legal).toBe(false);
    expect(lesserTooHigh.violations.some((v) => v.code === "ROD_LEVEL_CAP_EXCEEDED")).toBe(true);

    // CRB p. 536: Max 1 Metamagic Rod per spell
    const twoRods = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell", "Maximize Spell"],
      ownedMetamagicFeats: [],
      ownedRods: [
        { name: "Lesser Empower Rod", metamagic: "Empower Spell", tier: "lesser", chargesRemaining: 3 },
        { name: "Lesser Maximize Rod", metamagic: "Maximize Spell", tier: "lesser", chargesRemaining: 3 },
      ],
    });
    expect(twoRods.legal).toBe(false);
    expect(twoRods.violations.some((v) => v.code === "MULTIPLE_RODS_FORBIDDEN")).toBe(true);
  });

  it("handles spontaneous casting time increase and Quicken Spell swift-action override + Heighten DC", () => {
    const spontEmpower = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell"],
      ownedMetamagicFeats: ["Empower Spell"],
      isSpontaneousCaster: true,
      baseCastingTime: "standard",
    });
    expect(spontEmpower.effectiveCastingTime).toBe("full-round");

    const spontQuicken = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Quicken Spell"],
      ownedMetamagicFeats: ["Quicken Spell"],
      isSpontaneousCaster: true,
      baseCastingTime: "standard",
    });
    expect(spontQuicken.effectiveCastingTime).toBe("swift");

    const heightened = resolveMetamagic({
      spellName: "Grease",
      baseSpellLevel: 1,
      appliedMetamagic: ["Heighten Spell"],
      ownedMetamagicFeats: ["Heighten Spell"],
      heightenTargetLevel: 5,
    });
    expect(heightened.legal).toBe(true);
    expect(heightened.effectiveSlotLevel).toBe(5);
    expect(heightened.effectiveDcSpellLevel).toBe(5);
  });
});
