/**
 * Wave C3 (Part 2) Test Suite: Consumables, Scrolls, Wands, Staves, Potions,
 * Extracts, Metamagic Rods, Weapon Blanches & Curated Pack Overlays.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  alchemistBase2ndExtractSlots,
  bonus2ndLevelSlotsFromIntMod,
  computePotionPriceGp,
  computeScrollPriceGp,
  computeWandPriceGp,
  evaluateAcceleratedDrinker,
  evaluateAlchemicalAllocation,
  evaluateAlchemicalAllocationSlotBudget,
  evaluateBrewPotionLegality,
  evaluateExtractSharing,
  evaluateMetamagicRodUse,
  evaluateSpellItemActivation,
  evaluateWeaponBlanch,
  normalizeConsumableKind,
  normalizeMetamagicRodTier,
  normalizeSpellItemKind,
  normalizeTargetRange,
  normalizeWeaponBlanchMaterial,
} from "../../module/rules/consumables-engine";
import {
  createActorPreparationPipeline,
  validateRuleElement,
  type ActorPipelineInput,
} from "../../module/rules/index";
import type { PF1RuleElementSource } from "../../module/engine/types";

interface CuratedConsumableEntry {
  readonly id: string;
  readonly name: string;
  readonly uuid: string;
  readonly consumableKind: string;
  readonly priceGp: number;
  readonly original_book_verified: boolean;
  readonly rules: readonly PF1RuleElementSource[];
}

interface CuratedConsumablesFile {
  readonly schemaVersion: string;
  readonly description: string;
  readonly original_book_verified: boolean;
  readonly consumables: readonly CuratedConsumableEntry[];
}

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const CURATED_PATH = join(REPO_ROOT, "packs/next-overrides/curated_consumables.json");
const PACKS_ITEMS_ROOT = join(REPO_ROOT, "packs/items");

function collectPackItemIds(dir: string, acc = new Set<string>()): Set<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectPackItemIds(full, acc);
      continue;
    }
    if (!entry.endsWith(".yaml") || entry.startsWith("_")) continue;
    const text = readFileSync(full, "utf8");
    const match = /^_id:\s*(\S+)/m.exec(text);
    if (match?.[1]) acc.add(match[1]);
  }
  return acc;
}

function makeBaseActor(overrides: Partial<ActorPipelineInput> = {}): ActorPipelineInput {
  return {
    actorId: "test-consumables-actor",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
    level: 5,
    bab: 3,
    baseSize: "med",
    baseAbilities: { str: 12, dex: 14, con: 12, int: 12, wis: 12, cha: 10 },
    classes: { fighter: 5 },
    items: [],
    rollOptionToggles: {},
    ...overrides,
  };
}

describe("Wave C3 Part 2: Pure Consumables Engine (Track B Lean 4 Parity)", () => {
  it("fails closed on unrecognized strings while normalizing spaces, hyphens, underscores, and camelCase", () => {
    expect(normalizeConsumableKind("potion")).toBe("potion");
    expect(normalizeConsumableKind("Alchemist Extract")).toBe("extract");
    expect(normalizeConsumableKind("alchemist_extract")).toBe("extract");
    expect(normalizeConsumableKind("metamagic-rod")).toBe("metamagic-rod");
    expect(normalizeConsumableKind("metamagicRod")).toBe("metamagic-rod");
    expect(normalizeConsumableKind("mystery-vial")).toBeNull();
    expect(normalizeConsumableKind("")).toBeNull();

    expect(normalizeSpellItemKind("wand")).toBe("wand");
    expect(normalizeSpellItemKind("tome")).toBeNull();

    expect(normalizeMetamagicRodTier("Lesser")).toBe("lesser");
    expect(normalizeMetamagicRodTier("standard")).toBe("normal");
    expect(normalizeMetamagicRodTier("mythic")).toBeNull();

    expect(normalizeWeaponBlanchMaterial("cold iron")).toBe("coldIron");
    expect(normalizeWeaponBlanchMaterial("cold-iron")).toBe("coldIron");
    expect(normalizeWeaponBlanchMaterial("cold_iron")).toBe("coldIron");
    expect(normalizeWeaponBlanchMaterial("coldIron")).toBe("coldIron");
    expect(normalizeWeaponBlanchMaterial("silver")).toBe("alchemicalSilver");
    expect(normalizeWeaponBlanchMaterial("ghost_salt")).toBe("ghostSalt");
    expect(normalizeWeaponBlanchMaterial("mithral")).toBeNull();

    expect(normalizeTargetRange("Personal")).toBe("personal");
    expect(normalizeTargetRange("touch")).toBe("touch");
    expect(normalizeTargetRange("unknown-range")).toBeNull();
  });

  it("enforces Brew Potion CRB p. 549 legality, L3 cap, non-Personal range, extract ban, and exact pricing", () => {
    const validClw = evaluateBrewPotionLegality({
      spellLevel: 1,
      targetRange: "touch",
      casterHasBrewPotion: true,
      spellOnCasterList: true,
      casterLevel: 1,
      minSpellCl: 1,
      isExtract: false,
    });
    expect(validClw.legal).toBe(true);
    expect(validClw.marketPriceGp).toBe(50);
    expect(validClw.craftCostGp).toBe(25);
    expect(validClw.craftHours).toBe(2);

    const validCantrip = evaluateBrewPotionLegality({
      spellLevel: 0,
      targetRange: "touch",
      casterHasBrewPotion: true,
      spellOnCasterList: true,
      casterLevel: 1,
      minSpellCl: 1,
      isExtract: false,
    });
    expect(validCantrip.legal).toBe(true);
    expect(validCantrip.marketPriceGp).toBe(25);
    expect(validCantrip.craftCostGp).toBe(12.5);

    const validHaste = evaluateBrewPotionLegality({
      spellLevel: 3,
      targetRange: "close",
      casterHasBrewPotion: true,
      spellOnCasterList: true,
      casterLevel: 5,
      minSpellCl: 5,
      isExtract: false,
    });
    expect(validHaste.legal).toBe(true);
    expect(validHaste.marketPriceGp).toBe(750);
    expect(validHaste.craftCostGp).toBe(375);
    expect(validHaste.craftHours).toBe(8);

    // Negative traps
    expect(evaluateBrewPotionLegality({
      spellLevel: 4,
      targetRange: "touch",
      casterHasBrewPotion: true,
      spellOnCasterList: true,
      casterLevel: 7,
      minSpellCl: 7,
      isExtract: false,
    }).reasons).toContain("spell-level-exceeds-potion-cap");

    expect(evaluateBrewPotionLegality({
      spellLevel: 1,
      targetRange: "personal",
      casterHasBrewPotion: true,
      spellOnCasterList: true,
      casterLevel: 1,
      minSpellCl: 1,
      isExtract: false,
    }).reasons).toContain("personal-range-forbidden-for-potion");

    expect(evaluateBrewPotionLegality({
      spellLevel: 1,
      targetRange: "touch",
      casterHasBrewPotion: true,
      spellOnCasterList: true,
      casterLevel: 1,
      minSpellCl: 1,
      isExtract: true,
    }).reasons).toContain("alchemist-extract-cannot-brew-potion");

    expect(evaluateBrewPotionLegality({
      spellLevel: 2,
      targetRange: "touch",
      casterHasBrewPotion: true,
      spellOnCasterList: false,
      casterLevel: 3,
      minSpellCl: 3,
      isExtract: false,
    }).reasons).toContain("spell-not-on-caster-list");

    expect(evaluateBrewPotionLegality({
      spellLevel: 2,
      targetRange: "touch",
      casterHasBrewPotion: true,
      spellOnCasterList: true,
      casterLevel: 2,
      minSpellCl: 3,
      isExtract: false,
    }).reasons).toContain("caster-level-below-minimum-spell-cl");

    expect(computePotionPriceGp(4, 7)).toBeNull();
    expect(computePotionPriceGp(0, 1)).toBe(25);
  });

  it("matches InheritedRules.lean: Alchemical Allocation, daily 2nd-level extract budget, and Infusion sharing", () => {
    expect(evaluateAlchemicalAllocation({ consumableKind: "potion", remaining2ndLevelExtractSlots: 2 }))
      .toEqual({ legal: true, normalizedKind: "potion", slotsConsumed: 1, remainingSlotsAfter: 1, reason: null });
    expect(evaluateAlchemicalAllocation({ consumableKind: "elixir", remaining2ndLevelExtractSlots: 1 }))
      .toEqual({ legal: true, normalizedKind: "elixir", slotsConsumed: 1, remainingSlotsAfter: 0, reason: null });

    // Adversarial negative traps: extract strictly rejected, 0 slots rejected, oil rejected
    const extractAttempt = evaluateAlchemicalAllocation({ consumableKind: "extract", remaining2ndLevelExtractSlots: 3 });
    expect(extractAttempt.legal).toBe(false);
    expect(extractAttempt.slotsConsumed).toBe(0);
    expect(extractAttempt.reason).toBe("extract-is-not-potion-or-elixir");

    expect(evaluateAlchemicalAllocation({ consumableKind: "potion", remaining2ndLevelExtractSlots: 0 }).legal).toBe(false);
    expect(evaluateAlchemicalAllocation({ consumableKind: "oil", remaining2ndLevelExtractSlots: 2 }).legal).toBe(false);
    expect(evaluateAlchemicalAllocation({ consumableKind: "unknown", remaining2ndLevelExtractSlots: 2 }).legal).toBe(false);

    // InheritedRules.lean:434-441 exact boundary matrix
    expect(alchemistBase2ndExtractSlots(4)).toBe(1);
    expect(bonus2ndLevelSlotsFromIntMod(4)).toBe(1);
    expect(evaluateAlchemicalAllocationSlotBudget({ alchLevel: 3, intMod: 4, usesClaimed: 1 }).legal).toBe(false);
    expect(evaluateAlchemicalAllocationSlotBudget({ alchLevel: 4, intMod: 0, usesClaimed: 1 }).legal).toBe(false);
    expect(evaluateAlchemicalAllocationSlotBudget({ alchLevel: 4, intMod: 4, usesClaimed: 2 }).legal).toBe(true);
    expect(evaluateAlchemicalAllocationSlotBudget({ alchLevel: 4, intMod: 4, usesClaimed: 3 }).legal).toBe(false);
    expect(evaluateAlchemicalAllocationSlotBudget({ alchLevel: 7, intMod: 4, usesClaimed: 4 }).legal).toBe(true);
    expect(evaluateAlchemicalAllocationSlotBudget({ alchLevel: 7, intMod: 4, usesClaimed: 5 }).legal).toBe(false);

    // InheritedRules.lean:265-267 extract sharing
    expect(evaluateExtractSharing({ isSelf: true, hasInfusionDiscovery: false }).legal).toBe(true);
    expect(evaluateExtractSharing({ isSelf: false, hasInfusionDiscovery: true }).legal).toBe(true);
    expect(evaluateExtractSharing({ isSelf: false, hasInfusionDiscovery: false }).legal).toBe(false);
  });

  it("matches InheritedRules.lean:458-469 Accelerated Drinker (potion-only, starts in hand)", () => {
    expect(evaluateAcceleratedDrinker({ hasTrait: true, consumableKind: "potion", startsInHand: true }))
      .toEqual({ eligible: true, actionCost: "move", normalizedKind: "potion", reason: null });

    const extractCase = evaluateAcceleratedDrinker({ hasTrait: true, consumableKind: "extract", startsInHand: true });
    expect(extractCase.eligible).toBe(false);
    expect(extractCase.actionCost).toBe("standard");

    const notInHand = evaluateAcceleratedDrinker({ hasTrait: true, consumableKind: "potion", startsInHand: false });
    expect(notInHand.eligible).toBe(false);
    expect(notInHand.actionCost).toBe("standard");

    const noTrait = evaluateAcceleratedDrinker({ hasTrait: false, consumableKind: "potion", startsInHand: true });
    expect(noTrait.eligible).toBe(false);
    expect(noTrait.actionCost).toBe("standard");

    const elixirCase = evaluateAcceleratedDrinker({ hasTrait: true, consumableKind: "elixir", startsInHand: true });
    expect(elixirCase.eligible).toBe(false);
    expect(elixirCase.actionCost).toBe("standard");
  });

  it("matches InheritedRules.lean:198-226, 340-361, 443-456 for Scrolls, Wands, and Staves", () => {
    // Scroll check-free (on-list, ability met, userCL >= itemCL)
    const scrollFree = evaluateSpellItemActivation({
      kind: "scroll",
      spellLevel: 3,
      itemCL: 5,
      baseDC: 14,
      userCL: 9,
      userDC: 20,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: true,
      userCastingAbilityScore: 18,
      chargesRemaining: 1,
    });
    expect(scrollFree.legal).toBe(true);
    expect(scrollFree.provokesAoO).toBe(true);
    expect(scrollFree.usableBeforeSpellSlots).toBe(false);
    expect(scrollFree.effectiveCL).toBe(5); // fixed item CL
    expect(scrollFree.effectiveDC).toBe(14); // fixed item DC
    expect(scrollFree.activationMode).toBe("check-free");
    expect(scrollFree.chargesConsumed).toBe(1);

    // Scroll CL check when userCL < itemCL (DC = itemCL + 1)
    const scrollClCheck = evaluateSpellItemActivation({
      kind: "scroll",
      spellLevel: 4,
      itemCL: 7,
      baseDC: 16,
      userCL: 5,
      userDC: 18,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: true,
      userCastingAbilityScore: 16,
      chargesRemaining: 1,
    });
    expect(scrollClCheck.activationMode).toBe("cl-check");
    expect(scrollClCheck.requiresCasterLevelCheck).toBe(true);
    expect(scrollClCheck.casterLevelCheckDC).toBe(8);

    // Scroll off-list + low ability -> UMD DC 20+CL AND emulate-ability DC 15+10+SL
    const scrollUmd = evaluateSpellItemActivation({
      kind: "scroll",
      spellLevel: 3,
      itemCL: 5,
      baseDC: 14,
      userCL: 0,
      userDC: 0,
      onUserSpellList: false,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 10,
      chargesRemaining: 1,
      umdBonus: 12,
    });
    expect(scrollUmd.activationMode).toBe("umd");
    expect(scrollUmd.requiresUMD).toBe(true);
    expect(scrollUmd.umdDC).toBe(25);
    expect(scrollUmd.requiresEmulateAbility).toBe(true);
    expect(scrollUmd.emulateAbilityDC).toBe(28);
    expect(scrollUmd.umdAutoSucceeds).toBe(false);

    // Wand L4 legal, no AoO, pre-slot Paladin/Ranger activation
    const wandL4 = evaluateSpellItemActivation({
      kind: "wand",
      spellLevel: 4,
      itemCL: 7,
      baseDC: 16,
      userCL: 0,
      userDC: 0,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 10,
      chargesRemaining: 50,
    });
    expect(wandL4.legal).toBe(true);
    expect(wandL4.provokesAoO).toBe(false);
    expect(wandL4.usableBeforeSpellSlots).toBe(true);
    expect(wandL4.effectiveCL).toBe(7); // fixed
    expect(wandL4.effectiveDC).toBe(16); // fixed
    expect(wandL4.activationMode).toBe("check-free");
    expect(wandL4.chargesConsumed).toBe(1);

    // Wand L5 ILLEGAL (CRB p. 496)
    const wandL5 = evaluateSpellItemActivation({
      kind: "wand",
      spellLevel: 5,
      itemCL: 9,
      baseDC: 17,
      userCL: 9,
      userDC: 22,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: true,
      userCastingAbilityScore: 18,
      chargesRemaining: 50,
    });
    expect(wandL5.legal).toBe(false);
    expect(wandL5.reasons).toContain("wand-spell-level-exceeds-4");

    // Wand off-list -> UMD DC 20
    const wandUmd = evaluateSpellItemActivation({
      kind: "wand",
      spellLevel: 1,
      itemCL: 1,
      baseDC: 11,
      userCL: 0,
      userDC: 0,
      onUserSpellList: false,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 8,
      chargesRemaining: 10,
      umdBonus: 19,
    });
    expect(wandUmd.requiresUMD).toBe(true);
    expect(wandUmd.umdDC).toBe(20);
    expect(wandUmd.umdAutoSucceeds).toBe(true);

    // Staff dominates wand/scroll when wielder CL/DC exceed item minimum
    const staffStrong = evaluateSpellItemActivation({
      kind: "staff",
      spellLevel: 3,
      itemCL: 8,
      baseDC: 14,
      userCL: 15,
      userDC: 23,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: true,
      userCastingAbilityScore: 22,
      chargesRemaining: 10,
      chargesCost: 2,
    });
    expect(staffStrong.legal).toBe(true);
    expect(staffStrong.provokesAoO).toBe(false);
    expect(staffStrong.usableBeforeSpellSlots).toBe(true);
    expect(staffStrong.effectiveCL).toBe(15);
    expect(staffStrong.effectiveDC).toBe(23);
    expect(staffStrong.chargesConsumed).toBe(2);

    // CE-01: Level-1 Paladin (on-list, ability >= 11, NO spell slots unlocked) uses wand check-free but MUST use UMD for scroll
    const paladinL1Wand = evaluateSpellItemActivation({
      kind: "wand",
      spellLevel: 1,
      itemCL: 1,
      baseDC: 11,
      userCL: 0,
      userDC: 0,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 14,
      chargesRemaining: 50,
    });
    expect(paladinL1Wand.legal).toBe(true);
    expect(paladinL1Wand.activationMode).toBe("check-free");
    expect(paladinL1Wand.requiresUMD).toBe(false);

    const paladinL1Scroll = evaluateSpellItemActivation({
      kind: "scroll",
      spellLevel: 1,
      itemCL: 1,
      baseDC: 11,
      userCL: 0,
      userDC: 0,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 14,
      chargesRemaining: 1,
    });
    expect(paladinL1Scroll.legal).toBe(true);
    expect(paladinL1Scroll.activationMode).toBe("umd");
    expect(paladinL1Scroll.requiresUMD).toBe(true);
    expect(paladinL1Scroll.umdDC).toBe(21);
    expect(paladinL1Scroll.requiresCasterLevelCheck).toBe(false);
    expect(paladinL1Scroll.reasons).toEqual([]);

    // Pre-slot user cannot bypass UMD even if a stale userCL >= itemCL is supplied
    const preSlotHighClScroll = evaluateSpellItemActivation({
      kind: "scroll",
      spellLevel: 1,
      itemCL: 1,
      baseDC: 11,
      userCL: 5,
      userDC: 13,
      onUserSpellList: true,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 14,
      chargesRemaining: 1,
    });
    expect(preSlotHighClScroll.activationMode).toBe("umd");
    expect(preSlotHighClScroll.requiresUMD).toBe(true);
    expect(preSlotHighClScroll.umdDC).toBe(21);
    expect(preSlotHighClScroll.reasons).toEqual([]);

    // Staff falls back to item minimum when wielder CL/DC are lower and charges suffice
    const staffWeak = evaluateSpellItemActivation({
      kind: "staff",
      spellLevel: 3,
      itemCL: 8,
      baseDC: 14,
      userCL: 5,
      userDC: 12,
      onUserSpellList: false,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 10,
      chargesRemaining: 5,
      chargesCost: 2,
    });
    expect(staffWeak.legal).toBe(true);
    expect(staffWeak.effectiveCL).toBe(8);
    expect(staffWeak.effectiveDC).toBe(14);
    expect(staffWeak.chargesConsumed).toBe(2);
    expect(staffWeak.requiresUMD).toBe(true);
    expect(staffWeak.umdDC).toBe(20);

    // Staff rejects activation when remaining charges < chargesCost
    const staffInsufficientCharges = evaluateSpellItemActivation({
      kind: "staff",
      spellLevel: 3,
      itemCL: 8,
      baseDC: 14,
      userCL: 5,
      userDC: 12,
      onUserSpellList: false,
      userHasSpellSlotsUnlocked: false,
      userCastingAbilityScore: 10,
      chargesRemaining: 1,
      chargesCost: 2,
    });
    expect(staffInsufficientCharges.legal).toBe(false);
    expect(staffInsufficientCharges.reasons).toContain("insufficient-charges");

    // Canonical pricing helpers
    expect(computeScrollPriceGp(0, 1)).toBe(12.5);
    expect(computeScrollPriceGp(1, 1)).toBe(25);
    expect(computeScrollPriceGp(3, 5)).toBe(375);
    expect(computeWandPriceGp(0, 1)).toBe(375);
    expect(computeWandPriceGp(1, 1)).toBe(750);
    expect(computeWandPriceGp(1, 1, 25)).toBe(375);
    expect(computeWandPriceGp(5, 9)).toBeNull();
  });

  it("matches CegarHardening.lean:270-284 for Metamagic Rods", () => {
    // Legal lesser rod at SL 3, 3rd use of day, with separate Empower (+2 non-rod adj)
    const lesserOk = evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 3,
      dailyUsesUsed: 2,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
      nonRodAdjustment: 3,
      traitReduction: 0,
      maxCastableSlot: 6,
    });
    expect(lesserOk.legal).toBe(true);
    expect(lesserOk.slotLevelAdjustment).toBe(0);
    expect(lesserOk.remainingDailyUsesAfter).toBe(0);
    expect(lesserOk.effectiveSlotWithOtherFeats).toBe(6);

    // Negative traps
    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 4,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
    }).legal).toBe(false);

    expect(evaluateMetamagicRodUse({
      tier: "normal",
      spellLevel: 6,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
    }).legal).toBe(true);

    expect(evaluateMetamagicRodUse({
      tier: "normal",
      spellLevel: 7,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
    }).legal).toBe(false);

    expect(evaluateMetamagicRodUse({
      tier: "greater",
      spellLevel: 9,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
    }).legal).toBe(true);

    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 3,
      dailyUsesUsed: 3,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
    }).reasons).toContain("metamagic-rod-daily-uses-exhausted");

    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 2,
      dailyUsesUsed: 0,
      isAlchemistExtract: true,
      alreadyAppliedRodThisCast: false,
    }).reasons).toContain("alchemist-extract-cannot-use-metamagic-rod");

    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 2,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: true,
    }).reasons).toContain("cannot-stack-two-metamagic-rods-on-same-spell");

    // Rod cannot donate reduction to other feats (CegarHardening.lean:279)
    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 3,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
      nonRodAdjustment: 3,
      traitReduction: 0,
      maxCastableSlot: 5,
    }).reasons).toContain("effective-slot-exceeds-max-castable-slot");

    // CE-02: Default <= 9 slot cap applies even when maxCastableSlot is omitted (CegarHardening.lean:275)
    const over9OmittedCap = evaluateMetamagicRodUse({
      tier: "greater",
      spellLevel: 8,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
      nonRodAdjustment: 3,
    });
    expect(over9OmittedCap.legal).toBe(false);
    expect(over9OmittedCap.effectiveSlotWithOtherFeats).toBe(11);
    expect(over9OmittedCap.reasons).toContain("effective-slot-exceeds-max-castable-slot");

    // CE-02: Invalid nonRodAdjustment and traitReduction fail closed instead of coercing to 0
    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 3,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
      nonRodAdjustment: -2,
    }).reasons).toContain("invalid-non-rod-adjustment");

    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 3,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
      nonRodAdjustment: 1.5,
    }).reasons).toContain("invalid-non-rod-adjustment");

    expect(evaluateMetamagicRodUse({
      tier: "lesser",
      spellLevel: 3,
      dailyUsesUsed: 0,
      isAlchemistExtract: false,
      alreadyAppliedRodThisCast: false,
      traitReduction: Number.NaN,
    }).reasons).toContain("invalid-trait-reduction");
  });

  it("enforces Weapon Blanch 1-hit weapon vs 10-hit ammo consumption and Ghost Salt incorporeal rule", () => {
    const silverActive = evaluateWeaponBlanch({ blanchMaterial: "silver", hitsConsumed: 0 });
    expect(silverActive.valid).toBe(true);
    expect(silverActive.active).toBe(true);
    expect(silverActive.bypassesDR).toEqual(["alchemicalSilver"]);
    expect(silverActive.grantsIncorporealFullDamage).toBe(false);
    expect(silverActive.marketPriceGp).toBe(5);

    const silverSpent = evaluateWeaponBlanch({ blanchMaterial: "alchemical-silver", hitsConsumed: 1 });
    expect(silverSpent.active).toBe(false);
    expect(silverSpent.expended).toBe(true);
    expect(silverSpent.bypassesDR).toEqual([]);

    const ammoColdIron = evaluateWeaponBlanch({ blanchMaterial: "cold iron", hitsConsumed: 9, isAmmo: true });
    expect(ammoColdIron.active).toBe(true);
    expect(ammoColdIron.remainingHits).toBe(1);
    expect(ammoColdIron.bypassesDR).toEqual(["coldIron"]);

    const ghostSalt = evaluateWeaponBlanch({ blanchMaterial: "ghostSalt", hitsConsumed: 0 });
    expect(ghostSalt.active).toBe(true);
    expect(ghostSalt.bypassesDR).toEqual([]);
    expect(ghostSalt.grantsIncorporealFullDamage).toBe(true);
    expect(ghostSalt.marketPriceGp).toBe(200);

    expect(evaluateWeaponBlanch({ blanchMaterial: "adamantine", hitsConsumed: 0 }).bypassesDR).toEqual(["adamantine"]);
    expect(evaluateWeaponBlanch({ blanchMaterial: "mithral", hitsConsumed: 0 }).valid).toBe(false);
  });
});

describe("Wave C3 Part 2: Curated Consumables Overlay Audit & Live Pipeline Execution", () => {
  const curated = JSON.parse(readFileSync(CURATED_PATH, "utf8")) as CuratedConsumablesFile;
  const packItemIds = collectPackItemIds(PACKS_ITEMS_ROOT);
  const byName = new Map(curated.consumables.map((entry) => [entry.name, entry]));

  it("contains >= 40 verified real packs/items entries with 0 dangling UUIDs, honest provenance, and 100% valid Rule Elements", () => {
    expect(curated.original_book_verified).toBe(false);
    expect(curated.consumables.length).toBeGreaterThanOrEqual(40);

    const seenIds = new Set<string>();
    let totalRules = 0;
    const validationErrors: string[] = [];

    for (const entry of curated.consumables) {
      expect(seenIds.has(entry.id), `duplicate id ${entry.id}`).toBe(false);
      seenIds.add(entry.id);

      expect(packItemIds.has(entry.id), `missing packs/items _id for ${entry.name} (${entry.id})`).toBe(true);
      expect(entry.uuid).toBe(`Compendium.pf1-next.items.${entry.id}`);
      expect(entry.uuid.includes("Compendium.pf1.")).toBe(false);
      expect(entry.original_book_verified).toBe(false);
      expect(normalizeConsumableKind(entry.consumableKind)).not.toBeNull();
      expect(entry.rules.length).toBeGreaterThan(0);

      // Collect RollOption producers declared by this entry to verify zero dead self:item-active:* predicates
      const producedOptions = new Set<string>();
      for (const rule of entry.rules) {
        totalRules += 1;
        const result = validateRuleElement(rule);
        if (!result.valid) {
          validationErrors.push(`${entry.name}/${rule.id ?? rule.key}: ${result.errors.join("; ")}`);
        }
        if (rule.key === "RollOption") {
          producedOptions.add(rule.option);
        }
      }

      const rawJson = JSON.stringify(entry.rules);
      expect(rawJson.includes("Compendium.pf1.")).toBe(false);
      for (const m of rawJson.matchAll(/self:item-active:[a-z0-9-]+/g)) {
        expect(
          producedOptions.has(m[0]),
          `${entry.name} references self option ${m[0]} without a RollOption producer`,
        ).toBe(true);
      }
    }

    expect(validationErrors).toEqual([]);
    expect(totalRules).toBeGreaterThanOrEqual(60);
  });

  it("executes representative curated consumables live through createActorPreparationPipeline() + evaluateRollContext()", () => {
    const pipeline = createActorPreparationPipeline();

    const antitoxin = byName.get("Antitoxin")!;
    const antiplague = byName.get("Antiplague")!;
    const twitchTonic = byName.get("Tonic, Twitch")!;
    const clearEar = byName.get("Clear Ear")!;
    const sootheSyrup = byName.get("Soothe Syrup")!;
    const stillgut = byName.get("Stillgut")!;
    const alchemistsFire = byName.get("Alchemist's Fire")!;
    const alkaliFlask = byName.get("Alkali Flask")!;
    const stalkersOil = byName.get("Oil, Stalkers")!;
    const fireWardGel = byName.get("Gel, Fire Ward")!;
    const furyDrops = byName.get("Fury Drops")!;
    const bloodblock = byName.get("Bloodblock")!;
    const meditationTea = byName.get("Tea, Meditation")!;
    const seishinru = byName.get("Seishinru, Spirit Elixir")!;

    const prepared = pipeline.prepare(makeBaseActor({
      rules: [
        ...antitoxin.rules,
        ...antiplague.rules,
        ...twitchTonic.rules,
        ...clearEar.rules,
        ...sootheSyrup.rules,
        ...stillgut.rules,
        ...alchemistsFire.rules,
        ...alkaliFlask.rules,
        ...stalkersOil.rules,
        ...fireWardGel.rules,
        ...furyDrops.rules,
        ...bloodblock.rules,
        ...meditationTea.rules,
        ...seishinru.rules,
      ],
      rollOptionToggles: {
        "self:item-active:antitoxin": true,
        "self:item-active:antiplague": true,
        "self:item-active:twitch-tonic": true,
        "self:item-active:clear-ear": true,
        "self:item-active:soothe-syrup": true,
        "self:item-active:stillgut": true,
        "self:item-active:alchemists-fire": true,
        "self:item-active:alkali-flask": true,
        "self:item-active:stalkers-oil": true,
        "self:item-active:fire-ward-gel": true,
        "self:item-active:fury-drops": true,
        "self:item-active:bloodblock": true,
        "self:item-active:meditation-tea": true,
        "self:item-active:seishinru-spirit-elixir": true,
      },
    }));

    // Antitoxin: +5 alchemical Fort vs poison ONLY (0 vs disease from Antitoxin; Antiplague gives +5 vs disease)
    expect(pipeline.evaluateRollContext(prepared, "fort", { options: ["source:poison"] }).modifiers.get("fort")).toBe(5);
    expect(pipeline.evaluateRollContext(prepared, "fort", { options: ["source:disease"] }).modifiers.get("fort")).toBe(5);
    expect(pipeline.evaluateRollContext(prepared, "fort", { options: ["source:trap"] }).modifiers.get("fort") ?? 0).toBe(0);

    // Soothe Syrup + Stillgut: same-type alchemical bonuses MUST NOT stack (max(5, 5) = 5, not 10!)
    const vsNauseated = pipeline.evaluateRollContext(prepared, "fort", { options: ["source:nauseated"] });
    expect(vsNauseated.modifiers.get("fort")).toBe(5);
    expect(vsNauseated.shadowed.some((s) => s.bonusType === "alchemical" && s.lostValue === 5)).toBe(true);

    // Twitch Tonic: +2 alchemical vs sleep/paralysis/staggered (does not stack with Fury Drops +1 alchemical Will -> max(2, 1) = 2!)
    expect(pipeline.evaluateRollContext(prepared, "will", { options: ["source:sleep"] }).modifiers.get("will")).toBe(2);
    expect(pipeline.evaluateRollContext(prepared, "ref", { options: ["source:paralysis"] }).modifiers.get("ref")).toBe(2);
    expect(pipeline.evaluateRollContext(prepared, "ref", { options: ["source:fear"] }).modifiers.get("ref") ?? 0).toBe(0);

    // Clear Ear: +2 alchemical Perception/Knowledge, -2 penalty Diplomacy/Cha checks
    const clearEarRes = pipeline.evaluateRollContext(prepared, "skill:per");
    expect(clearEarRes.modifiers.get("skill:per")).toBe(2);
    expect(clearEarRes.modifiers.get("skill:knw")).toBe(2);
    expect(clearEarRes.modifiers.get("skill:dip")).toBe(-2);
    expect(clearEarRes.modifiers.get("ability-check:cha")).toBe(-2);

    // Bloodblock + Stalker's Oil
    expect(clearEarRes.modifiers.get("skill:hea")).toBe(5);
    expect(clearEarRes.modifiers.get("skill:ste")).toBe(2);

    // Fury Drops: +2 alchemical Str/Con, +1 alchemical Will, -2 penalty AC (fan-out into ac-normal/ac-touch/ac-ff; 10 + 2 Dex - 2 = 10)
    expect(prepared.stage2.abilityTotals.str).toBe(14);
    expect(prepared.stage2.abilityTotals.con).toBe(14);
    expect(prepared.stage3.totals.get("will")).toBe(1);
    expect(prepared.stage3.totals.get("ac-normal")).toBe(-2);
    expect(prepared.stage3.totals.get("ac-touch")).toBe(-2);
    expect(prepared.stage3.totals.get("ac-ff")).toBe(-2);
    expect(prepared.stage4.derived.ac.normal).toBe(10);

    // Meditation Tea: +2 alchemical vs mind-affecting (max(2, 1 from Fury Drops) = 2 on Will)
    expect(pipeline.evaluateRollContext(prepared, "will", { options: ["source:mind-affecting"] }).modifiers.get("will")).toBe(2);

    // Fire Ward Gel: ResistanceDR energy-resistance fire 5, poolMax 20
    const firePool = prepared.stage3.defenses.energyResistancePools?.find((p) => p.energyType === "fire");
    expect(firePool?.value).toBe(5);
    expect(firePool?.poolMax).toBe(20);

    // Alchemist's Fire: 1d6 fire DamageDice + on-hit burning ActionTrigger
    const fireAttack = pipeline.evaluateRollContext(prepared, "ranged-damage", { event: "on-hit" });
    expect(fireAttack.damageDice.extraDice.some((d) => d.formula === "1d6" && d.damageType === "fire")).toBe(true);
    expect(fireAttack.actionTriggers.some((t) => t.outcome.kind === "apply-condition" && t.outcome.conditionId === "burning")).toBe(true);

    // Alkali Flask: 2× 1d6 acid against target:type:ooze vs 1× 1d6 acid normally
    const vsOoze = pipeline.evaluateRollContext(prepared, "ranged-damage", { options: ["target:type:ooze"] });
    const oozeAcidParts = vsOoze.damageDice.extraDice.filter((d) => d.damageType === "acid");
    expect(oozeAcidParts.length).toBe(2);
    const vsGoblinAcidParts = fireAttack.damageDice.extraDice.filter((d) => d.damageType === "acid");
    expect(vsGoblinAcidParts.length).toBe(1);

    // Seishinru toggle active in Stage 1/4 rollContext
    expect(prepared.stage4.rollContext.options.has("self:item-active:seishinru-spirit-elixir")).toBe(true);

    // CE-03: Burst jar (1 sonic damage, UE p. 107) and Ghast retch flask (DC 12 Fort save negates nauseated)
    const burstJar = byName.get("Burst jar")!;
    const burstTrigger = burstJar.rules.find((r) => r.key === "ActionTrigger");
    expect(burstTrigger?.key).toBe("ActionTrigger");
    if (burstTrigger?.key === "ActionTrigger" && burstTrigger.outcome.kind === "apply-damage") {
      expect(burstTrigger.outcome.formula).toBe("1");
      expect(burstTrigger.outcome.damageType).toBe("sonic");
    }
    expect(burstTrigger?.citation?.page).toBe(107);

    const ghastRetch = byName.get("Ghast retch flask")!;
    const ghastTrigger = ghastRetch.rules.find((r) => r.key === "ActionTrigger");
    expect(ghastTrigger?.key).toBe("ActionTrigger");
    if (ghastTrigger?.key === "ActionTrigger" && ghastTrigger.outcome.kind === "apply-condition") {
      expect(ghastTrigger.outcome.conditionId).toBe("nauseated");
      expect(ghastTrigger.outcome.save).toEqual({ type: "fort", dc: "12" });
    }

    // Toggle-off sanity check: inactive consumables grant ZERO bonuses
    const inactive = pipeline.prepare(makeBaseActor({
      rules: [...antitoxin.rules, ...clearEar.rules, ...furyDrops.rules],
      rollOptionToggles: {},
    }));
    expect(pipeline.evaluateRollContext(inactive, "fort", { options: ["source:poison"] }).modifiers.get("fort") ?? 0).toBe(0);
    expect(pipeline.evaluateRollContext(inactive, "skill:per").modifiers.get("skill:per") ?? 0).toBe(0);
    expect(inactive.stage2.abilityTotals.str).toBe(12);
  });
});
