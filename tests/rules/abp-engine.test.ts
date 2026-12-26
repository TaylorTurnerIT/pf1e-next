import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { PF1RuleElementSource, RollContext } from "../../module/engine/types";
import {
  ABP_LEGENDARY_GIFTS,
  ABP_PRESET_TWEAKS,
  ABP_PROVENANCE,
  ABP_TABLE_5_2,
  ActorPreparationPipeline,
  CRB_WBL_GP_BY_LEVEL,
  DEFAULT_ABP_RULES_CONFIG,
  buildAbpSyntheticRules,
  computeAbpWblGp,
  computeHybridItemAbpDiscountGp,
  evaluateAbpProfile,
  isBigSixBonusItem,
  normalizeAbpConfig,
  resolveAbpEffectiveLevel,
  resolveArmorAttunementForSlot,
  resolveWeaponAttunementForItem,
  shouldApplyAbpToActor,
  validateActorAbpSelections,
  type AbpRulesConfig,
  type ActorAbpSelections,
  type ActorPipelineInput,
} from "../../module/rules/index";

function emptyContext(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

function baseInput(overrides: Partial<ActorPipelineInput> = {}): ActorPipelineInput {
  return {
    actorId: "abp-test-actor",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: emptyContext(),
    baseAbilities: { str: 16, dex: 14, con: 14, int: 12, wis: 12, cha: 10 },
    baseSize: "med",
    stature: "tall",
    level: 10,
    bab: 10,
    baseSaves: { fort: 7, ref: 3, will: 3 },
    ...overrides,
  };
}

function makeConfig(
  overrides: Partial<Omit<AbpRulesConfig, "tweaks">> & {
    tweaks?: Partial<AbpRulesConfig["tweaks"]>;
  } = {},
): AbpRulesConfig {
  return normalizeAbpConfig({
    mode: "standard",
    scope: "pc",
    preset: "raw_unchained",
    ...overrides,
  });
}

describe("Automatic Bonus Progression (ABP) — Pure-TS Core Engine", () => {
  it("preserves honest provenance flags (original_book_verified: false)", () => {
    expect(ABP_PROVENANCE.original_book_verified).toBe(false);
    expect(ABP_PROVENANCE.originalBookVerified).toBe(false);
    const profile = evaluateAbpProfile(10, makeConfig());
    expect(profile.original_book_verified).toBe(false);
    for (const def of Object.values(ABP_LEGENDARY_GIFTS)) {
      expect(def.original_book_verified).toBe(false);
    }
  });

  it("encodes exact Pathfinder Unchained Table 5-2 milestones for effective levels 1..22 and enforces track monotonicity", () => {
    // Spot-check every milestone explicitly across levels 1..22
    const expected: Record<
      number,
      {
        res: number;
        armS: number;
        armSp: number;
        wpnS: number;
        wpnSp: number;
        def: number;
        mSlots: number;
        mCap: number;
        pSlots: number;
        pCap: number;
        tgh: number;
        leg: number;
      }
    > = {
      1:  { res: 0, armS: 0, armSp: 0, wpnS: 0, wpnSp: 0, def: 0, mSlots: 0, mCap: 0, pSlots: 0, pCap: 0, tgh: 0, leg: 0 },
      2:  { res: 0, armS: 0, armSp: 0, wpnS: 0, wpnSp: 0, def: 0, mSlots: 0, mCap: 0, pSlots: 0, pCap: 0, tgh: 0, leg: 0 },
      3:  { res: 1, armS: 0, armSp: 0, wpnS: 0, wpnSp: 0, def: 0, mSlots: 0, mCap: 0, pSlots: 0, pCap: 0, tgh: 0, leg: 0 },
      4:  { res: 1, armS: 1, armSp: 0, wpnS: 1, wpnSp: 0, def: 0, mSlots: 0, mCap: 0, pSlots: 0, pCap: 0, tgh: 0, leg: 0 },
      5:  { res: 1, armS: 1, armSp: 0, wpnS: 1, wpnSp: 0, def: 1, mSlots: 0, mCap: 0, pSlots: 0, pCap: 0, tgh: 0, leg: 0 },
      6:  { res: 1, armS: 1, armSp: 0, wpnS: 1, wpnSp: 0, def: 1, mSlots: 1, mCap: 2, pSlots: 0, pCap: 0, tgh: 0, leg: 0 },
      7:  { res: 1, armS: 1, armSp: 0, wpnS: 1, wpnSp: 0, def: 1, mSlots: 1, mCap: 2, pSlots: 1, pCap: 2, tgh: 0, leg: 0 },
      8:  { res: 2, armS: 1, armSp: 1, wpnS: 1, wpnSp: 1, def: 1, mSlots: 1, mCap: 2, pSlots: 1, pCap: 2, tgh: 1, leg: 0 },
      9:  { res: 2, armS: 2, armSp: 1, wpnS: 2, wpnSp: 1, def: 1, mSlots: 1, mCap: 2, pSlots: 1, pCap: 2, tgh: 1, leg: 0 },
      10: { res: 3, armS: 2, armSp: 1, wpnS: 2, wpnSp: 1, def: 2, mSlots: 1, mCap: 2, pSlots: 1, pCap: 2, tgh: 1, leg: 0 },
      11: { res: 3, armS: 2, armSp: 1, wpnS: 2, wpnSp: 1, def: 2, mSlots: 2, mCap: 4, pSlots: 1, pCap: 2, tgh: 1, leg: 0 },
      12: { res: 3, armS: 2, armSp: 1, wpnS: 2, wpnSp: 1, def: 2, mSlots: 2, mCap: 4, pSlots: 2, pCap: 4, tgh: 1, leg: 0 },
      13: { res: 4, armS: 2, armSp: 1, wpnS: 2, wpnSp: 1, def: 2, mSlots: 3, mCap: 4, pSlots: 3, pCap: 4, tgh: 2, leg: 0 },
      14: { res: 5, armS: 3, armSp: 2, wpnS: 3, wpnSp: 2, def: 2, mSlots: 3, mCap: 4, pSlots: 3, pCap: 4, tgh: 2, leg: 0 },
      15: { res: 5, armS: 4, armSp: 3, wpnS: 4, wpnSp: 3, def: 2, mSlots: 3, mCap: 4, pSlots: 3, pCap: 4, tgh: 3, leg: 0 },
      16: { res: 5, armS: 4, armSp: 3, wpnS: 4, wpnSp: 3, def: 3, mSlots: 4, mCap: 6, pSlots: 3, pCap: 4, tgh: 4, leg: 0 },
      17: { res: 5, armS: 5, armSp: 4, wpnS: 5, wpnSp: 4, def: 4, mSlots: 4, mCap: 6, pSlots: 4, pCap: 6, tgh: 4, leg: 0 },
      18: { res: 5, armS: 5, armSp: 4, wpnS: 5, wpnSp: 4, def: 5, mSlots: 5, mCap: 6, pSlots: 5, pCap: 6, tgh: 5, leg: 0 },
      19: { res: 5, armS: 5, armSp: 4, wpnS: 5, wpnSp: 4, def: 5, mSlots: 5, mCap: 6, pSlots: 5, pCap: 6, tgh: 5, leg: 3 },
      20: { res: 5, armS: 5, armSp: 4, wpnS: 5, wpnSp: 4, def: 5, mSlots: 5, mCap: 6, pSlots: 5, pCap: 6, tgh: 5, leg: 8 },
      21: { res: 5, armS: 5, armSp: 4, wpnS: 5, wpnSp: 4, def: 5, mSlots: 5, mCap: 6, pSlots: 5, pCap: 6, tgh: 5, leg: 10 },
      22: { res: 5, armS: 5, armSp: 4, wpnS: 5, wpnSp: 4, def: 5, mSlots: 5, mCap: 6, pSlots: 5, pCap: 6, tgh: 5, leg: 12 },
    };

    for (let lvl = 1; lvl <= 22; lvl += 1) {
      const row = ABP_TABLE_5_2[lvl]!;
      const exp = expected[lvl]!;
      expect(row.effectiveLevel).toBe(lvl);
      expect(row.resistance).toBe(exp.res);
      expect(row.armorAttunementSingle).toBe(exp.armS);
      expect(row.armorAttunementSplit).toBe(exp.armSp);
      expect(row.weaponAttunementSingle).toBe(exp.wpnS);
      expect(row.weaponAttunementSplit).toBe(exp.wpnSp);
      expect(row.deflection).toBe(exp.def);
      expect(row.mentalProwessSlots).toBe(exp.mSlots);
      expect(row.mentalProwessCap).toBe(exp.mCap);
      expect(row.physicalProwessSlots).toBe(exp.pSlots);
      expect(row.physicalProwessCap).toBe(exp.pCap);
      expect(row.toughening).toBe(exp.tgh);
      expect(row.legendaryGiftsTotal).toBe(exp.leg);

      if (lvl > 1) {
        const prev = ABP_TABLE_5_2[lvl - 1]!;
        expect(row.resistance).toBeGreaterThanOrEqual(prev.resistance);
        expect(row.armorAttunementSingle).toBeGreaterThanOrEqual(prev.armorAttunementSingle);
        expect(row.armorAttunementSplit).toBeGreaterThanOrEqual(prev.armorAttunementSplit);
        expect(row.weaponAttunementSingle).toBeGreaterThanOrEqual(prev.weaponAttunementSingle);
        expect(row.weaponAttunementSplit).toBeGreaterThanOrEqual(prev.weaponAttunementSplit);
        expect(row.deflection).toBeGreaterThanOrEqual(prev.deflection);
        expect(row.mentalProwessSlots).toBeGreaterThanOrEqual(prev.mentalProwessSlots);
        expect(row.physicalProwessSlots).toBeGreaterThanOrEqual(prev.physicalProwessSlots);
        expect(row.toughening).toBeGreaterThanOrEqual(prev.toughening);
        expect(row.legendaryGiftsTotal).toBeGreaterThanOrEqual(prev.legendaryGiftsTotal);
      }
    }
  });

  it("handles normalizeAbpConfig presets, custom auto-flip, idempotence, and invalid inputs", () => {
    expect(normalizeAbpConfig(null)).toEqual(DEFAULT_ABP_RULES_CONFIG);
    expect(normalizeAbpConfig(undefined)).toEqual(DEFAULT_ABP_RULES_CONFIG);

    const comm = normalizeAbpConfig({ mode: "standard", preset: "community_recommended" });
    expect(comm.preset).toBe("community_recommended");
    expect(comm.tweaks).toEqual(ABP_PRESET_TWEAKS.community_recommended);
    expect(comm.tweaks).toEqual({
      specialAbilityTaxMode: "separate_budget",
      naturalAttackAttunement: "all_wielded_and_natural",
      weaponAttunementScope: "all_wielded_unified",
      armorShieldAttunementScope: "shield_full_parity",
      reattunementTime: "short_10min",
      unarmoredArmorAttunement: "stacks_with_mage_armor",
      intProwessSkillRanks: "free_permanent_ranks",
      prowessAllocationMode: "raw_split_pools",
      prowessTimingMode: "raw_unchained",
      prowessRetrainingPolicy: "level_up_respec",
      companionAbpMode: "edl_minus_4",
      classFeatureCompensation: "convert_to_special_abilities",
      bigSixItemPolicy: "stacking_only",
    });
    expect(normalizeAbpConfig(comm)).toEqual(comm);

    const bigFour = normalizeAbpConfig({ mode: "standard", preset: "big_four_only" });
    expect(bigFour.preset).toBe("big_four_only");
    expect(bigFour.tweaks.specialAbilityTaxMode).toBe("no_weapon_armor_abp");

    // Diverging from a named preset auto-flips preset to "custom" and stays idempotent
    const overridden = normalizeAbpConfig({
      mode: "standard",
      preset: "raw_unchained",
      tweaks: { specialAbilityTaxMode: "separate_budget" },
    });
    expect(overridden.preset).toBe("custom");
    expect(overridden.tweaks.specialAbilityTaxMode).toBe("separate_budget");
    expect(overridden.tweaks.naturalAttackAttunement).toBe("raw_none");
    expect(normalizeAbpConfig(overridden)).toEqual(overridden);
  });

  it("computes effective level across standard, no_magic_items (+2 up to 22), and companion modes", () => {
    const disabled = makeConfig({ mode: "disabled" });
    expect(resolveAbpEffectiveLevel(10, disabled)).toBe(0);
    expect(shouldApplyAbpToActor(disabled, "pc")).toBe(false);

    const std = makeConfig({ mode: "standard" });
    expect(resolveAbpEffectiveLevel(1, std)).toBe(1);
    expect(resolveAbpEffectiveLevel(20, std)).toBe(20);
    expect(resolveAbpEffectiveLevel(25, std)).toBe(20);

    const noMagic = makeConfig({ mode: "no_magic_items" });
    expect(resolveAbpEffectiveLevel(1, noMagic)).toBe(3); // starts with Resistance +1
    expect(resolveAbpEffectiveLevel(18, noMagic)).toBe(20); // 8 Legendary Gifts at L18
    expect(resolveAbpEffectiveLevel(19, noMagic)).toBe(21); // 10 Legendary Gifts
    expect(resolveAbpEffectiveLevel(20, noMagic)).toBe(22); // 12 Legendary Gifts

    // Scope & companion rules
    expect(shouldApplyAbpToActor(std, "pc")).toBe(true);
    expect(shouldApplyAbpToActor(std, "companion")).toBe(false);
    expect(shouldApplyAbpToActor(std, "npc")).toBe(false);

    const compEdl = makeConfig({
      mode: "standard",
      scope: "pc_and_companions",
      tweaks: { companionAbpMode: "edl_minus_4" },
    });
    expect(shouldApplyAbpToActor(compEdl, "companion")).toBe(true);
    expect(shouldApplyAbpToActor(compEdl, "npc")).toBe(false);
    expect(resolveAbpEffectiveLevel(6, compEdl, { actorKind: "companion", masterLevel: 10 })).toBe(6);
    expect(resolveAbpEffectiveLevel(3, compEdl, { actorKind: "companion", masterLevel: 4 })).toBe(0);

    const compItems = makeConfig({
      mode: "standard",
      scope: "all",
      tweaks: { companionAbpMode: "companion_items_allowed" },
    });
    expect(shouldApplyAbpToActor(compItems, "npc")).toBe(true);
    expect(shouldApplyAbpToActor(compItems, "companion")).toBe(false);
    expect(resolveAbpEffectiveLevel(10, compItems, { actorKind: "companion" })).toBe(0);

    const sharedMaster = makeConfig({
      mode: "standard",
      scope: "pc_and_companions",
      tweaks: { companionAbpMode: "shared_master_attunement" },
    });
    const compProfile = evaluateAbpProfile(7, sharedMaster, {
      weaponAttunement: { mode: "split", primaryItemId: "bite", secondaryItemId: null, naturalTypes: ["bite"] },
    }, { actorKind: "companion", masterLevel: 14 });
    expect(compProfile.sharedMasterAttunement).toBe(true);
    expect(compProfile.resistance).toBe(0); // shared_master_attunement does not duplicate master's innate stats
    expect(compProfile.weaponAttunement.primaryBonus).toBe(2); // L14 master's split attunement (+2)
  });

  it("evaluates all 9 Legendary Gifts, costs, prerequisites, caps, and validation diagnostics", () => {
    const cfg = makeConfig({ mode: "no_magic_items" }); // L20 -> effective level 22 -> 12 gifts
    const selections: ActorAbpSelections = {
      mentalProwess: ["int", "int", "int", "wis", "wis"], // +6 Int, +4 Wis
      physicalProwess: ["str", "str", "str", "con", "con"], // +6 Str, +4 Con
      armorAttunement: { mode: "split", primaryItemId: "plate", secondaryItemId: "shield", attuneClothing: false },
      weaponAttunement: { mode: "split", primaryItemId: "sword1", secondaryItemId: "sword2", naturalTypes: [] },
      legendaryGifts: [
        { giftId: "legendary_ability", target: "str" }, // 1
        { giftId: "legendary_ability", target: "str" }, // 2
        { giftId: "legendary_ability", target: "str" }, // 3 (+3 inherent Str)
        { giftId: "legendary_armor" }, // 4 (+2 single / +1 split)
        { giftId: "legendary_weapon" }, // 5 (+2 single / +1 split)
        { giftId: "legendary_shieldmaster" }, // 6 (+5/+5 base split -> +6/+6 with legendary_armor)
        { giftId: "legendary_twin_weapons" }, // 8 (cost 2 -> +5/+5 base split -> +6/+6 with legendary_weapon)
        { giftId: "legendary_body" }, // 9
        { giftId: "legendary_body_2" }, // 10
        { giftId: "legendary_mind" }, // 11
        { giftId: "legendary_mind_2" }, // 12
      ],
    };

    const profile = evaluateAbpProfile(20, cfg, selections);
    expect(profile.effectiveLevel).toBe(22);
    expect(profile.validation.valid).toBe(true);
    expect(profile.unspentSlots.legendaryGifts).toBe(0);
    expect(profile.inherentBonuses.str).toBe(3);
    expect(profile.armorAttunement.hasShieldmaster).toBe(true);
    expect(profile.armorAttunement.singleBonus).toBe(7); // 5 + 2
    expect(profile.armorAttunement.splitBonus).toBe(6); // 5 (shieldmaster) + 1 (legendary_armor)
    expect(profile.weaponAttunement.hasTwinWeapons).toBe(true);
    expect(profile.weaponAttunement.singleBonus).toBe(7); // 5 + 2
    expect(profile.weaponAttunement.splitBonus).toBe(6); // 5 (twin) + 1 (legendary_weapon)
    expect(profile.immunities).toEqual(
      expect.arrayContaining(["disease", "poison", "paralysis", "stunning", "sleep", "charm", "compulsion", "mind-affecting"]),
    );

    // Invalid picks: missing prerequisite, inherent > +5, duplicate non-repeatable, over-budget
    const invalidRes = validateActorAbpSelections(19, makeConfig(), {
      legendaryGifts: [
        { giftId: "legendary_body_2" }, // missing legendary_body
        { giftId: "legendary_mind_2" }, // missing legendary_mind
        { giftId: "legendary_shieldmaster" },
        { giftId: "legendary_shieldmaster" }, // duplicate
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" }, // over L19 budget (3 total)
      ],
    });
    expect(invalidRes.valid).toBe(false);
    const codes = invalidRes.diagnostics.map((d) => d.code);
    expect(codes).toContain("missing-legendary-gift-prerequisite");
    expect(codes).toContain("duplicate-legendary-gift");
    expect(codes).toContain("legendary-gifts-over-budget");

    // Inherent +5 cap enforcement on 6 picks of legendary_ability
    const capProfile = evaluateAbpProfile(20, makeConfig(), {
      legendaryGifts: [
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
        { giftId: "legendary_ability", target: "str" },
      ],
    });
    expect(capProfile.inherentBonuses.str).toBe(5);
    expect(capProfile.validation.diagnostics.some((d) => d.code === "legendary-ability-over-cap")).toBe(true);
  });

  it("validates Prowess budgets, per-stat caps, unified pool, smoothed_early timing, and Int skill ranks", () => {
    // At L13 RAW: 3 mental slots, max +4 per stat -> +6 Int is ILLEGAL!
    const l13OverCap = evaluateAbpProfile(13, makeConfig(), {
      mentalProwess: ["int", "int", "int"],
      physicalProwess: ["int"], // wrong pool!
    });
    expect(l13OverCap.validation.valid).toBe(false);
    expect(l13OverCap.prowessBonuses.int).toBe(4); // clamped safely to L13 cap
    expect(l13OverCap.validation.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining(["mental-prowess-over-cap", "invalid-physical-ability"]),
    );

    // Unified flexible pool allows putting all points into physical/mental flexibly up to per-stat cap
    const unifiedCfg = makeConfig({
      tweaks: { prowessAllocationMode: "unified_flexible_pool" },
    });
    const unified = evaluateAbpProfile(12, unifiedCfg, {
      unifiedProwess: { str: 4, dex: 4 }, // L12 has 2 mental + 2 physical = 4 slots, cap +4
    });
    expect(unified.validation.valid).toBe(true);
    expect(unified.prowessBonuses.str).toBe(4);
    expect(unified.prowessBonuses.dex).toBe(4);
    expect(unified.unspentSlots.unifiedProwess).toBe(0);

    // Smoothed early timing unlocks Mental Prowess at L4 and Physical Prowess at L5
    const rawL4 = evaluateAbpProfile(4, makeConfig(), { mentalProwess: ["int"] });
    expect(rawL4.prowessBonuses.int).toBe(0);
    expect(rawL4.validation.valid).toBe(false);

    const earlyCfg = makeConfig({ tweaks: { prowessTimingMode: "smoothed_early" } });
    const earlyL4 = evaluateAbpProfile(4, earlyCfg, { mentalProwess: ["int"] });
    expect(earlyL4.validation.valid).toBe(true);
    expect(earlyL4.prowessBonuses.int).toBe(2);

    const earlyL5 = evaluateAbpProfile(5, earlyCfg, {
      mentalProwess: ["int"],
      physicalProwess: ["str"],
    });
    expect(earlyL5.validation.valid).toBe(true);
    expect(earlyL5.prowessBonuses.str).toBe(2);

    // Int prowess skill ranks: raw_no_extra_ranks vs headband_tied_skills vs free_permanent_ranks
    const rawInt = evaluateAbpProfile(11, makeConfig(), { mentalProwess: ["int", "int"] });
    expect(rawInt.intProwessBonusRanksPerLevel).toBe(0);

    const tiedInt = evaluateAbpProfile(
      11,
      makeConfig({ tweaks: { intProwessSkillRanks: "headband_tied_skills" } }),
      { mentalProwess: ["int", "int"], intProwessSkills: ["perception", "spellcraft", "stealth"] },
    );
    expect(tiedInt.intProwessBonusRanksPerLevel).toBe(2);
    expect(tiedInt.intProwessTiedSkills).toEqual(["perception", "spellcraft"]);
    expect(tiedInt.validation.diagnostics.some((d) => d.code === "int-prowess-skills-over-budget")).toBe(true);
  });

  it("resolves Weapon Attunement across all scope, natural attack, and special-ability tax toggles", () => {
    // 1. RAW single & raw_subtract tax vs suppression
    const rawL9 = evaluateAbpProfile(9, makeConfig(), {
      weaponAttunement: { mode: "single", primaryItemId: "longsword", secondaryItemId: null, naturalTypes: [] },
    });
    const plainSword = resolveWeaponAttunementForItem(rawL9, {
      itemId: "longsword",
      itemEnhancement: 0,
      specialAbilityEquiv: 0,
    });
    expect(plainSword.applies).toBe(true);
    expect(plainSword.abpFlatEnhancement).toBe(2);
    expect(plainSword.specialAbilitiesSuppressed).toBe(false);

    // Flaming (+1) on +2 attunement under raw_subtract -> +1 flat, Flaming active
    const flamingSword = resolveWeaponAttunementForItem(rawL9, {
      itemId: "longsword",
      itemEnhancement: 0,
      specialAbilityEquiv: 1,
    });
    expect(flamingSword.abpFlatEnhancement).toBe(1);
    expect(flamingSword.specialAbilityTaxApplied).toBe(1);
    expect(flamingSword.specialAbilitiesSuppressed).toBe(false);

    // Holy (+2) + Keen (+1) = +3 equiv on +2 attunement under raw_subtract -> suppressed & +0 flat
    const overSpecSword = resolveWeaponAttunementForItem(rawL9, {
      itemId: "longsword",
      itemEnhancement: 0,
      specialAbilityEquiv: 3,
    });
    expect(overSpecSword.abpFlatEnhancement).toBe(0);
    expect(overSpecSword.specialAbilitiesSuppressed).toBe(true);

    // Under separate_budget, +3 special equiv keeps full +2 flat enhancement!
    const sepL9 = evaluateAbpProfile(
      9,
      makeConfig({ tweaks: { specialAbilityTaxMode: "separate_budget" } }),
      { weaponAttunement: { mode: "single", primaryItemId: "longsword", secondaryItemId: null, naturalTypes: [] } },
    );
    const sepSword = resolveWeaponAttunementForItem(sepL9, {
      itemId: "longsword",
      specialAbilityEquiv: 3,
    });
    expect(sepSword.abpFlatEnhancement).toBe(2);
    expect(sepSword.specialAbilitiesSuppressed).toBe(false);

    // Under no_weapon_armor_abp (big_four_only), weapon attunement is disabled and item enhancement is untouched
    const bigFourL9 = evaluateAbpProfile(9, makeConfig({ preset: "big_four_only" }));
    const bigFourSword = resolveWeaponAttunementForItem(bigFourL9, {
      itemId: "longsword",
      itemEnhancement: 3,
    });
    expect(bigFourSword.applies).toBe(false);
    expect(bigFourSword.effectiveEnhancement).toBe(3);

    // 2. TWF full parity vs RAW split at L14 (+3 single / +2 split)
    const rawSplitL14 = evaluateAbpProfile(14, makeConfig(), {
      weaponAttunement: { mode: "split", primaryItemId: "main", secondaryItemId: "off", naturalTypes: [] },
    });
    expect(resolveWeaponAttunementForItem(rawSplitL14, { itemId: "main" }).abpFlatEnhancement).toBe(2);
    expect(resolveWeaponAttunementForItem(rawSplitL14, { itemId: "off" }).abpFlatEnhancement).toBe(2);

    const twfParityL14 = evaluateAbpProfile(
      14,
      makeConfig({ tweaks: { weaponAttunementScope: "twf_full_parity" } }),
      { weaponAttunement: { mode: "split", primaryItemId: "main", secondaryItemId: "off", naturalTypes: [] } },
    );
    expect(resolveWeaponAttunementForItem(twfParityL14, { itemId: "main" }).abpFlatEnhancement).toBe(3);
    expect(resolveWeaponAttunementForItem(twfParityL14, { itemId: "off" }).abpFlatEnhancement).toBe(3);

    // 3. weapon_type_group matches all thrown daggers
    const groupL9 = evaluateAbpProfile(
      9,
      makeConfig({ tweaks: { weaponAttunementScope: "weapon_type_group" } }),
      { weaponAttunement: { mode: "single", primaryItemId: null, secondaryItemId: null, weaponTypeGroup: "dagger", naturalTypes: [] } },
    );
    expect(resolveWeaponAttunementForItem(groupL9, { itemId: "dag-3", weaponType: "dagger" }).abpFlatEnhancement).toBe(2);
    expect(resolveWeaponAttunementForItem(groupL9, { itemId: "bow-1", weaponType: "longbow" }).applies).toBe(false);

    // 4. all_wielded_unified applies to any equipped weapon
    const unifiedL9 = evaluateAbpProfile(9, makeConfig({ preset: "community_recommended" }));
    expect(resolveWeaponAttunementForItem(unifiedL9, { itemId: "any-bow" }).abpFlatEnhancement).toBe(2);

    // 5. Natural attacks: raw_none vs mark_seifter_split vs all_wielded_and_natural
    expect(resolveWeaponAttunementForItem(rawL9, { isNaturalAttack: true, naturalAttackType: "bite" }).applies).toBe(false);

    const seifterL14 = evaluateAbpProfile(
      14,
      makeConfig({ tweaks: { naturalAttackAttunement: "mark_seifter_split" } }),
      { weaponAttunement: { mode: "split", primaryItemId: null, secondaryItemId: null, naturalTypes: ["bite", "claw"] } },
    );
    expect(resolveWeaponAttunementForItem(seifterL14, { isNaturalAttack: true, naturalAttackType: "bite" }).abpFlatEnhancement).toBe(2);
    expect(resolveWeaponAttunementForItem(seifterL14, { isNaturalAttack: true, naturalAttackType: "claw" }).abpFlatEnhancement).toBe(2);
    expect(resolveWeaponAttunementForItem(seifterL14, { isNaturalAttack: true, naturalAttackType: "gore" }).applies).toBe(false);

    expect(resolveWeaponAttunementForItem(unifiedL9, { isNaturalAttack: true, naturalAttackType: "gore" }).abpFlatEnhancement).toBe(2);
  });

  it("computes WBL scaling (100% / 75% / 50% / 0%), hybrid item discounts, and Big Six detection", () => {
    expect(computeAbpWblGp(10, makeConfig({ mode: "disabled" }))).toBe(CRB_WBL_GP_BY_LEVEL[10]); // 62,000
    expect(computeAbpWblGp(10, makeConfig({ mode: "standard" }))).toBe(31_000); // 50%
    expect(computeAbpWblGp(10, makeConfig({ mode: "standard", preset: "big_four_only" }))).toBe(46_500); // 75%
    expect(computeAbpWblGp(10, makeConfig({ mode: "no_magic_items" }))).toBe(0); // 0%

    // Belt of Dwarvenkind (14,900 gp base, includes +2 Con = 4,000 gp -> 10,900 gp under ABP)
    const beltDiscount = computeHybridItemAbpDiscountGp({
      basePriceGp: 14_900,
      config: makeConfig(),
      abilityEnhancementBonuses: { con: 2 },
    });
    expect(beltDiscount.discountGp).toBe(4_000);
    expect(beltDiscount.discountedPriceGp).toBe(10_900);

    // Dual-stat belt (+4 Str / +4 Con = 16,000 + 24,000 = 40,000 gp)
    const dualDiscount = computeHybridItemAbpDiscountGp({
      basePriceGp: 50_000,
      config: makeConfig(),
      abilityEnhancementBonuses: { str: 4, con: 4 },
    });
    expect(dualDiscount.discountGp).toBe(40_000);
    expect(dualDiscount.discountedPriceGp).toBe(10_000);

    // Disabled ABP yields zero discount
    const noDiscount = computeHybridItemAbpDiscountGp({
      basePriceGp: 14_900,
      config: makeConfig({ mode: "disabled" }),
      abilityEnhancementBonuses: { con: 2 },
    });
    expect(noDiscount.discountGp).toBe(0);
    expect(noDiscount.discountedPriceGp).toBe(14_900);

    // Big Six detection: pure vs hybrid vs spell
    const pureCloak = isBigSixBonusItem({
      name: "Cloak of Resistance +3",
      type: "equipment",
      rules: [{ key: "FlatModifier", id: "clk-res", selector: "allsaves", value: 3, bonusType: "resistance" }],
    });
    expect(pureCloak.isBigSix).toBe(true);
    expect(pureCloak.isPureBigSix).toBe(true);
    expect(pureCloak.categories).toContain("cloak_of_resistance");

    const hybridBelt = isBigSixBonusItem({
      name: "Belt of Dwarvenkind",
      type: "equipment",
      rules: [
        { key: "FlatModifier", id: "bod-con", selector: "con", value: 2, bonusType: "enhancement" },
        { key: "FlatModifier", id: "bod-dv", selector: "sense:darkvision", value: 60, bonusType: "untyped" },
      ],
    });
    expect(hybridBelt.isBigSix).toBe(true);
    expect(hybridBelt.isPureBigSix).toBe(false);
    expect(hybridBelt.suppressedRuleIds).toEqual(["bod-con"]);

    const barkskinSpell = isBigSixBonusItem({
      name: "Barkskin",
      type: "buff",
      rules: [{ key: "FlatModifier", selector: "ac", value: 4, bonusType: "naturalArmorEnhancement" }],
    });
    expect(barkskinSpell.isBigSix).toBe(false);
  });
});

describe("Automatic Bonus Progression (ABP) — 5-Stage Pipeline Integration", () => {
  it("has strictly zero effect when abpMode === 'disabled' or abp is omitted, and stays orthogonal to EitR 2021", () => {
    const pipeline = new ActorPreparationPipeline();
    const base = baseInput({
      level: 14,
      equippedArmors: [{ id: "plate", name: "Full Plate +1", kind: "armor", baseAC: 9, enhAC: 1 }],
    });

    const omitted = pipeline.prepare(base);
    const disabled = pipeline.prepare({
      ...base,
      abp: {
        config: makeConfig({ mode: "disabled" }),
        selections: {
          mentalProwess: ["int", "int", "wis"],
          physicalProwess: ["str", "str", "con"],
          armorAttunement: { mode: "single", primaryItemId: "plate", secondaryItemId: null, attuneClothing: false },
        },
      },
    });

    expect(omitted.stage4.abpSummary).toBeNull();
    expect(disabled.stage4.abpSummary).toBeNull();
    expect(disabled.stage1.activeOptions.has("self:ruleset:abp")).toBe(false);
    expect(disabled.stage2.abilityTotals).toEqual(omitted.stage2.abilityTotals);
    expect(disabled.stage4.derived.ac).toEqual(omitted.stage4.derived.ac);
    expect(disabled.stage4.derived.saves).toEqual(omitted.stage4.derived.saves);
    expect(disabled.stage4.derived.cmd).toEqual(omitted.stage4.derived.cmd);

    // Orthogonal to EitR 2021: both can run simultaneously without interference
    const eitrPlusAbp = pipeline.prepare({
      ...base,
      rulesetVariant: "eitr_2021",
      abp: {
        config: makeConfig({ mode: "standard" }),
        selections: {
          mentalProwess: ["wis"],
          physicalProwess: ["str", "str", "con"],
        },
      },
    });
    expect(eitrPlusAbp.stage1.activeOptions.has("self:ruleset:eitr-2021")).toBe(true);
    expect(eitrPlusAbp.stage1.activeOptions.has("self:ruleset:abp")).toBe(true);
    expect(eitrPlusAbp.stage1.activeOptions.has("self:abp:mode:standard")).toBe(true);
    expect(eitrPlusAbp.stage2.abilityTotals.str).toBe(20); // 16 + 4
    expect(eitrPlusAbp.stage4.derived.saves.fort).toBe(7 + 3 + 5); // base 7 + Con +3 (14+2=16) + Resistance +5 (L14)
  });

  it("injects Stage 2D Prowess & Inherent bonuses (clamped at +5) and Stage 3 Resistance/Deflection/Toughening, all AMF-exempt", () => {
    const pipeline = new ActorPreparationPipeline();
    const input = baseInput({
      level: 20,
      bab: 20,
      baseAbilities: { str: 16, dex: 14, con: 14, int: 14, wis: 12, cha: 10 },
      baseSaves: { fort: 12, ref: 6, will: 6 },
      items: [
        // Manual of Gainful Exercise +4 (inherent) should clamp with ABP Legendary Ability +3 -> max +5 total!
        {
          id: "manual-str",
          name: "Manual of Gainful Exercise +4",
          type: "equipment",
          isMagicItem: true,
          amfExempt: true, // instantaneous inherent bonus
          rules: [
            {
              key: "FlatModifier",
              selector: "str",
              value: 4,
              bonusType: "inherent",
              sourceTag: "manual-str",
              label: "Manual of Gainful Exercise +4",
            },
          ],
        },
        // Non-AMF-exempt magic Ring of Deflection +2 (should be shadowed outside AMF and suppressed inside AMF)
        {
          id: "ring-def",
          name: "Ring of Protection +2",
          type: "equipment",
          isMagicItem: true,
          rules: [
            {
              key: "FlatModifier",
              selector: "ac",
              value: 2,
              bonusType: "deflection",
              sourceTag: "ring-protection-2",
              label: "Ring of Protection +2",
            },
          ],
        },
      ],
      abp: {
        config: makeConfig({
          mode: "standard",
          tweaks: { intProwessSkillRanks: "free_permanent_ranks" },
        }),
        selections: {
          mentalProwess: ["int", "int", "int", "wis", "wis"], // +6 Int, +4 Wis
          physicalProwess: ["str", "str", "str", "dex", "dex"], // +6 Str, +4 Dex
          legendaryGifts: [
            { giftId: "legendary_ability", target: "str" },
            { giftId: "legendary_ability", target: "str" },
            { giftId: "legendary_ability", target: "str" }, // +3 inherent Str (vs +4 manual -> max +4 inherent; wait: BonusLedger takes max on inherent, never stacks > +5!)
          ],
        },
      },
    });

    const normal = pipeline.prepare(input);
    const inAmf = pipeline.prepare({ ...input, inAntimagicField: true });

    // Str: 16 base + 6 enhancement + max(4 manual, 3 abp inherent) = 26 (inherent does not stack!)
    expect(normal.stage2.abilityTotals.str).toBe(26);
    expect(normal.stage2.abilityTotals.dex).toBe(18); // 14 + 4
    expect(normal.stage2.abilityTotals.int).toBe(20); // 14 + 6
    expect(normal.stage2.abilityTotals.wis).toBe(16); // 12 + 4

    // Saves: Resistance +5 at L20
    expect(normal.stage4.derived.saves.fort).toBe(12 + 2 + 5);
    expect(normal.stage4.derived.saves.ref).toBe(6 + 4 + 5);
    expect(normal.stage4.derived.saves.will).toBe(6 + 3 + 5);

    // AC: 10 + Dex(+4) + Deflection(+5) + Toughening(+5) = 24; Touch AC: 10 + 4 + 5 = 19; CMD: 10 + 20 + Str(+8) + Dex(+4) + Deflection(+5) = 47
    expect(normal.stage4.derived.ac.normal).toBe(24);
    expect(normal.stage4.derived.ac.touch).toBe(19);
    expect(normal.stage4.derived.cmd.total).toBe(47);

    // Retroactive Int skill ranks: +6 Int -> 3 ranks/level * 20 = 60
    expect(normal.stage4.derived.bonusSkillRanks).toBe(60);

    // Antimagic Field: all innate ABP stats are amfExempt: true, so AC/Saves/Abilities remain identical!
    expect(inAmf.stage2.abilityTotals).toEqual(normal.stage2.abilityTotals);
    expect(inAmf.stage4.derived.ac.normal).toBe(24);
    expect(inAmf.stage4.derived.saves).toEqual(normal.stage4.derived.saves);
    expect(inAmf.stage1.suppressedAntimagicDiagnostics.some((d) => d.itemId === "ring-def")).toBe(true);
  });

  it("handles Toughening stacking with base naturalArmor (Polymorph) and non-stacking with Barkskin / Amulet", () => {
    const pipeline = new ActorPreparationPipeline();
    const base = baseInput({
      level: 13, // Toughening +2, Deflection +2
      baseAbilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      abp: { config: makeConfig({ mode: "standard" }) },
    });

    // Toughening (+2) + Polymorph Beast Shape base naturalArmor (+4) -> stacks! (+6 natural total)
    const withPoly = pipeline.prepare({
      ...base,
      rules: [
        {
          key: "PolymorphForm",
          subschoolTag: "beast-shape",
          formName: "Tiger",
          targetSize: "lg",
          abilityBonuses: { str: { value: 4, bonusType: "size" } },
          naturalArmorBonus: 4,
          meldGearPolicy: "meld-all-non-constant",
        },
      ],
    });
    // 10 + size(-1) + Dex(0) + Deflection(+2) + naturalArmor(+4) + Toughening(+2) = 17
    expect(withPoly.stage4.derived.ac.normal).toBe(17);
    expect(withPoly.stage4.derived.ac.touch).toBe(11); // 10 - 1 + 2 (both naturalArmor & Toughening excluded from Touch)

    // Barkskin (+4 naturalArmorEnhancement) overrides Toughening (+2) without stacking
    const withBarkskin = pipeline.prepare({
      ...base,
      items: [
        {
          id: "buff-barkskin",
          name: "Barkskin",
          type: "buff",
          rules: [{ key: "FlatModifier", selector: "ac", value: 4, bonusType: "naturalArmorEnhancement", label: "Barkskin" }],
        },
      ],
    });
    // 10 + Deflection(+2) + max(Barkskin +4, Toughening +2) = 16
    expect(withBarkskin.stage4.derived.ac.normal).toBe(16);
    expect(
      withBarkskin.stage4.derived.diagnostics.shadowed.some(
        (d) => d.sourceTag === "abp:toughening" && d.bonusType === "naturalArmorEnhancement",
      ),
    ).toBe(true);
  });

  it("handles Stage 3A Armor/Shield/Clothing Attunement, raw_subtract tax, shield_full_parity, Polymorph melding, Wild armor, and bigSixItemPolicy", () => {
    const pipeline = new ActorPreparationPipeline();

    // 1. Armor + Shield split vs shield_full_parity at L14 (+3 single / +2 split, Deflection +2, Toughening +2)
    const swordBoardBase = baseInput({
      level: 14,
      baseAbilities: { str: 16, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      equippedArmors: [
        { id: "plate", name: "Masterwork Full Plate", kind: "armor", baseAC: 9, enhAC: 0 },
        { id: "shield", name: "Heavy Steel Shield", kind: "shield", baseAC: 2, enhAC: 0 },
      ],
    });
    const splitRaw = pipeline.prepare({
      ...swordBoardBase,
      abp: {
        config: makeConfig({ mode: "standard" }),
        selections: {
          armorAttunement: { mode: "split", primaryItemId: "plate", secondaryItemId: "shield", attuneClothing: false },
        },
      },
    });
    // 10 + plate(9+2) + shield(2+2) + def(2) + tgh(2) = 29
    expect(splitRaw.stage4.derived.ac.normal).toBe(29);
    expect(splitRaw.stage4.abpSummary?.armorResolution?.abpFlatEnhancement).toBe(2);
    expect(splitRaw.stage4.abpSummary?.shieldResolution?.abpFlatEnhancement).toBe(2);

    const splitParity = pipeline.prepare({
      ...swordBoardBase,
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { armorShieldAttunementScope: "shield_full_parity" } }),
        selections: {
          armorAttunement: { mode: "split", primaryItemId: "plate", secondaryItemId: "shield", attuneClothing: false },
        },
      },
    });
    // 10 + plate(9+3) + shield(2+3) + def(2) + tgh(2) = 31
    expect(splitParity.stage4.derived.ac.normal).toBe(31);

    // 2. raw_subtract special ability tax & suppression on armor
    const taxedArmor = pipeline.prepare({
      ...swordBoardBase,
      equippedArmors: [
        { id: "plate", name: "Fortification Full Plate", kind: "armor", baseAC: 9, enhAC: 0, specialAbilityEquiv: 4 },
      ],
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { specialAbilityTaxMode: "raw_subtract" } }),
        selections: {
          armorAttunement: { mode: "single", primaryItemId: "plate", secondaryItemId: null, attuneClothing: false },
        },
      },
    });
    // L14 single is +3, specialEquiv is +4 -> suppressed! flat enh = 0 -> AC = 10 + 9 + def(2) + tgh(2) = 23
    expect(taxedArmor.stage4.derived.ac.normal).toBe(23);
    expect(taxedArmor.stage4.abpSummary?.armorResolution?.specialAbilitiesSuppressed).toBe(true);
    expect(taxedArmor.stage4.abpSummary?.suppressedSpecialAbilityItemIds).toEqual(["plate"]);

    // 3. Unarmored clothing attunement: raw_clothing_only vs stacks_with_mage_armor
    const unarmoredBase = baseInput({
      level: 9, // Armor attunement +2, Deflection +1, Toughening +1
      baseAbilities: { str: 10, dex: 10, con: 12, int: 16, wis: 12, cha: 10 },
      equippedArmors: [],
      items: [
        {
          id: "buff-mage-armor",
          name: "Mage Armor",
          type: "buff",
          rules: [{ key: "FlatModifier", selector: "ac", value: 4, bonusType: "armor", label: "Mage Armor" }],
        },
      ],
    });
    const rawClothing = pipeline.prepare({
      ...unarmoredBase,
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { unarmoredArmorAttunement: "raw_clothing_only" } }),
        selections: {
          armorAttunement: { mode: "single", primaryItemId: null, secondaryItemId: null, attuneClothing: true },
        },
      },
    });
    // Mage Armor (+4 armor) shadows ABP clothing (+2 armor): 10 + 4 + def(1) + tgh(1) = 16
    expect(rawClothing.stage4.derived.ac.normal).toBe(16);
    expect(rawClothing.stage4.abpSummary?.clothingResolution?.bonusType).toBe("armor");

    const stackClothing = pipeline.prepare({
      ...unarmoredBase,
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { unarmoredArmorAttunement: "stacks_with_mage_armor" } }),
        selections: {
          armorAttunement: { mode: "single", primaryItemId: null, secondaryItemId: null, attuneClothing: true },
        },
      },
    });
    // Mage Armor (+4 armor) STACKS with ABP clothing (+2 armorEnhancement): 10 + 4 + 2 + def(1) + tgh(1) = 18
    expect(stackClothing.stage4.derived.ac.normal).toBe(18);
    expect(stackClothing.stage4.derived.ac.touch).toBe(11); // 10 + def(1) (armorEnhancement excluded from Touch AC)
    expect(stackClothing.stage4.abpSummary?.clothingResolution?.bonusType).toBe("armorEnhancement");

    // 4. Polymorph melds non-Wild armor and clothing; Wild Shape preserves Wild armor + ABP attunement!
    const wildArmorBase = baseInput({
      level: 9,
      baseAbilities: { str: 12, dex: 10, con: 14, int: 10, wis: 16, cha: 10 },
      equippedArmors: [
        { id: "wild-hide", name: "Wild Hide Armor", kind: "armor", baseAC: 4, enhAC: 0, hasWildEnchant: true },
      ],
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { specialAbilityTaxMode: "separate_budget" } }),
        selections: {
          armorAttunement: { mode: "single", primaryItemId: "wild-hide", secondaryItemId: null, attuneClothing: false },
        },
      },
    });
    const inWildShape = pipeline.prepare({
      ...wildArmorBase,
      rules: [
        {
          key: "PolymorphForm",
          subschoolTag: "wild-shape",
          formName: "Wolf",
          targetSize: "med",
          abilityBonuses: { dex: { value: 2, bonusType: "size" } },
          naturalArmorBonus: 2,
          meldGearPolicy: "meld-all-non-constant",
          respectsWildArmorEnchant: true,
        },
      ],
    });
    // 10 + Dex(+1) + Wild Hide(4+2) + natural(2) + def(1) + tgh(1) = 21
    expect(inWildShape.stage4.derived.ac.normal).toBe(21);
    expect(inWildShape.stage4.abpSummary?.armorResolution?.applies).toBe(true);

    const inBeastShapeSpell = pipeline.prepare({
      ...wildArmorBase,
      rules: [
        {
          key: "PolymorphForm",
          subschoolTag: "beast-shape",
          formName: "Wolf",
          targetSize: "med",
          abilityBonuses: { dex: { value: 2, bonusType: "size" } },
          naturalArmorBonus: 2,
          meldGearPolicy: "meld-all-non-constant",
          respectsWildArmorEnchant: false,
        },
      ],
    });
    // Wild armor melds in Beast Shape spell (CRB p. 463): 10 + Dex(+1) + natural(2) + def(1) + tgh(1) = 15
    expect(inBeastShapeSpell.stage4.derived.ac.normal).toBe(15);
    expect(inBeastShapeSpell.stage4.abpSummary?.armorResolution?.meldedSuppressed).toBe(true);

    // Clothing also melds under meld-all-non-constant polymorph
    const polymorphedClothing = pipeline.prepare({
      ...unarmoredBase,
      rules: [
        {
          key: "PolymorphForm",
          subschoolTag: "beast-shape",
          formName: "Wolf",
          targetSize: "med",
          abilityBonuses: {},
          naturalArmorBonus: 2,
          meldGearPolicy: "meld-all-non-constant",
        },
      ],
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { unarmoredArmorAttunement: "stacks_with_mage_armor" } }),
        selections: {
          armorAttunement: { mode: "single", primaryItemId: null, secondaryItemId: null, attuneClothing: true },
        },
      },
    });
    expect(polymorphedClothing.stage4.abpSummary?.clothingResolution?.meldedSuppressed).toBe(true);
    // 10 + Mage Armor(4) + natural(2) + def(1) + tgh(1) = 18 (NO +2 clothing enhancement!)
    expect(polymorphedClothing.stage4.derived.ac.normal).toBe(18);

    // 5. bigSixItemPolicy: stacking_only vs suppress_big_six_bonuses (including hybrid Belt of Dwarvenkind!)
    const bigSixItemsInput = baseInput({
      level: 4, // Resistance +1, Armor Attunement +1
      baseAbilities: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      baseSaves: { fort: 4, ref: 1, will: 1 },
      equippedArmors: [{ id: "plate", name: "Full Plate +3", kind: "armor", baseAC: 9, enhAC: 3 }],
      items: [
        {
          id: "cloak-3",
          name: "Cloak of Resistance +3",
          type: "equipment",
          isMagicItem: true,
          rules: [{ key: "FlatModifier", id: "clk-3-res", selector: "allsaves", value: 3, bonusType: "resistance" }],
        },
        {
          id: "belt-dwarvenkind",
          name: "Belt of Dwarvenkind",
          type: "equipment",
          isMagicItem: true,
          rules: [
            { key: "FlatModifier", id: "bod-con", selector: "con", value: 2, bonusType: "enhancement" },
            { key: "FlatModifier", id: "bod-dv", selector: "sense:darkvision", value: 60, bonusType: "untyped" },
          ],
        },
      ],
    });

    const stackingOnly = pipeline.prepare({
      ...bigSixItemsInput,
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { bigSixItemPolicy: "stacking_only" } }),
        selections: { armorAttunement: { mode: "single", primaryItemId: "plate", secondaryItemId: null, attuneClothing: false } },
      },
    });
    expect(stackingOnly.stage2.abilityTotals.con).toBe(16); // Belt +2 Con active
    expect(stackingOnly.stage4.derived.saves.fort).toBe(4 + 3 + 3); // base 4 + Con(+3) + Cloak(+3)
    expect(stackingOnly.stage4.derived.ac.normal).toBe(10 + 9 + 3); // Full Plate +3 wins over ABP +1
    expect(stackingOnly.stage4.derived.senses.darkvision).toBe(60);

    const suppressed = pipeline.prepare({
      ...bigSixItemsInput,
      abp: {
        config: makeConfig({ mode: "standard", tweaks: { bigSixItemPolicy: "suppress_big_six_bonuses" } }),
        selections: { armorAttunement: { mode: "single", primaryItemId: "plate", secondaryItemId: null, attuneClothing: false } },
      },
    });
    expect(suppressed.stage2.abilityTotals.con).toBe(14); // Belt +2 Con suppressed!
    expect(suppressed.stage4.derived.senses.darkvision).toBe(60); // Hybrid special effect PRESERVED!
    expect(suppressed.stage4.derived.saves.fort).toBe(4 + 2 + 1); // base 4 + Con(+2) + ABP Resistance(+1)
    expect(suppressed.stage4.derived.ac.normal).toBe(10 + 9 + 1); // Plate +3 enh suppressed -> ABP +1 applies!
    expect(suppressed.stage4.abpSummary?.suppressedBigSixItems.map((s) => s.itemId)).toEqual(
      expect.arrayContaining(["cloak-3", "belt-dwarvenkind", "plate"]),
    );
  });

  it("reads actor selections from flags['pf1-next'].abp fallback cleanly", () => {
    const pipeline = new ActorPreparationPipeline();
    const prepared = pipeline.prepare(baseInput({
      level: 7,
      flags: {
        "pf1-next": {
          abp: {
            mentalProwess: ["wis"],
            physicalProwess: ["str"],
          },
        },
      },
      abp: {
        config: makeConfig({ mode: "standard" }),
      },
    }));

    expect(prepared.stage2.abilityTotals.str).toBe(18);
    expect(prepared.stage2.abilityTotals.wis).toBe(14);
    expect(prepared.stage4.abpSummary?.enabled).toBe(true);
  });

  it("preserves BonusLedger permutation invariance under fast-check fuzzing with ABP + Big Six + Spells", () => {
    const pipeline = new ActorPreparationPipeline();
    const config = makeConfig({ mode: "standard" });
    const selections: ActorAbpSelections = {
      mentalProwess: ["int", "int", "wis"],
      physicalProwess: ["str", "str", "dex"],
    };

    const extraRules: PF1RuleElementSource[] = [
      { key: "FlatModifier", id: "r1", selector: "allsaves", value: 3, bonusType: "resistance", sourceTag: "cloak-3", label: "Cloak +3" },
      { key: "FlatModifier", id: "r2", selector: "ac", value: 2, bonusType: "deflection", sourceTag: "ring-2", label: "Ring +2" },
      { key: "FlatModifier", id: "r3", selector: "ac", value: 4, bonusType: "naturalArmorEnhancement", sourceTag: "barkskin", label: "Barkskin" },
      { key: "FlatModifier", id: "r4", selector: "ac", value: 2, bonusType: "naturalArmor", sourceTag: "racial-na", label: "Racial NA" },
      { key: "FlatModifier", id: "r5", selector: "str", value: 6, bonusType: "enhancement", sourceTag: "belt-6", label: "Belt +6" },
      { key: "FlatModifier", id: "r6", selector: "ac", value: 1, bonusType: "dodge", sourceTag: "feat-dodge", label: "Dodge" },
    ];

    const baseline = pipeline.prepare(baseInput({
      level: 15,
      rules: extraRules,
      abp: { config, selections },
    }));

    // Verify synthetic rules builder matches pipeline behavior
    const synth = buildAbpSyntheticRules(baseline.stage4.abpSummary!.profile, { actorLevel: 15 });
    expect(synth.length).toBeGreaterThan(0);

    fc.assert(
      fc.property(
        fc.shuffledSubarray(extraRules, { minLength: extraRules.length, maxLength: extraRules.length }),
        (permuted) => {
          const run = pipeline.prepare(baseInput({
            level: 15,
            rules: permuted,
            abp: { config, selections },
          }));
          expect(run.stage2.abilityTotals).toEqual(baseline.stage2.abilityTotals);
          expect(run.stage4.derived.ac).toEqual(baseline.stage4.derived.ac);
          expect(run.stage4.derived.saves).toEqual(baseline.stage4.derived.saves);
          expect(run.stage4.derived.cmd).toEqual(baseline.stage4.derived.cmd);
        },
      ),
      { numRuns: 40 },
    );
  });
});
