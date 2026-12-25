import { describe, expect, it } from "vitest";
import {
  canShareSpellWithDependent,
  computeAnimalCompanionProfile,
  computeFamiliarProfile,
  evaluateLeadership,
  evaluateSynthesistFusedState,
  getAnimalCompanionTableRow,
  getEidolonEvolutionPool,
  getEidolonMaxNaturalAttacks,
  isCompanionBodySlotAllowed,
  isCompanionFeatEligible,
  normalizeAnimalCompanionClass,
} from "../../module/rules/multibody-companion-engine";
import {
  allocateOccultistFocus,
  evaluateKineticistBlast,
  evaluateMediumSpirit,
  evaluateMesmeristStare,
  evaluatePsychicCast,
  kineticistDailyBurnCap,
  kineticistGatherPowerReduction,
  kineticistMaxBurnPerRound,
  normalizeGatherPowerMode,
  normalizeImplementSchool,
  normalizeMediumSpirit,
} from "../../module/rules/occult-subsystems-engine";
import {
  PRESTIGE_CLASS_CATALOG,
  PRESTIGE_CLASS_IDS,
  computeFractionalBaseBonuses,
  evaluatePrestigeClassProgression,
  normalizePrestigeClassId,
} from "../../module/rules/prestige-and-fractional";

/* -------------------------------------------------------------------------- */
/*  1. Multi-Body & Companions Engine                                         */
/* -------------------------------------------------------------------------- */

describe("multibody-companion-engine: animal companion EDL & CRB Table 3-8", () => {
  it("enforces Ranger L3 (edl=0) vs Ranger L4 (edl=1) and Boon Companion cap", () => {
    const r3 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "ranger", level: 3 }],
      totalCharacterLevel: 3,
      hasBoonCompanion: true,
    });
    expect(r3.hasCompanion).toBe(false);
    expect(r3.baseEffectiveDruidLevel).toBe(0);
    expect(r3.effectiveDruidLevel).toBe(0);
    expect(r3.boonCompanionBonus).toBe(0);
    expect(r3.warnings).toContain("boon_companion_requires_existing_companion_feature");

    const r4NoBoon = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "ranger", level: 4 }],
      totalCharacterLevel: 4,
    });
    expect(r4NoBoon.hasCompanion).toBe(true);
    expect(r4NoBoon.baseEffectiveDruidLevel).toBe(1);
    expect(r4NoBoon.effectiveDruidLevel).toBe(1);
    expect(r4NoBoon.table?.hitDice).toBe(2);
    expect(r4NoBoon.table?.specials.link).toBe(true);
    expect(r4NoBoon.table?.specials.shareSpells).toBe(true);
    expect(r4NoBoon.table?.specials.evasion).toBe(false);

    // Ranger 4 with Boon Companion at total charLevel 4 caps strictly at 4 (not 5)
    const r4BoonCapped = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "ranger", level: 4 }],
      totalCharacterLevel: 4,
      hasBoonCompanion: true,
    });
    expect(r4BoonCapped.effectiveDruidLevel).toBe(4);
    expect(r4BoonCapped.boonCompanionBonus).toBe(3);

    // Ranger 4 / Fighter 4 (charLevel 8) with Boon Companion gets full +4 -> EDL 5
    const r4f4 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "ranger", level: 4 }],
      totalCharacterLevel: 8,
      hasBoonCompanion: true,
    });
    expect(r4f4.effectiveDruidLevel).toBe(5);
    expect(r4f4.boonCompanionBonus).toBe(4);
    expect(r4f4.original_book_verified).toBe(false);
  });

  it("matches full-level classes (Druid, Hunter, Cavalier, Sacred Huntsmaster, Mad Dog)", () => {
    for (const cls of ["druid", "hunter", "cavalier", "Sacred Huntsmaster", "Mad Dog"]) {
      const p = computeAnimalCompanionProfile({
        classLevels: [{ classSlug: cls, level: 9 }],
        totalCharacterLevel: 9,
      });
      expect(p.effectiveDruidLevel).toBe(9);
      expect(p.table?.hitDice).toBe(8);
      expect(p.table?.baseAttackBonus).toBe(6);
      expect(p.table?.naturalArmorBonus).toBe(6);
      expect(p.table?.strDexBonus).toBe(3);
      expect(p.table?.bonusTricks).toBe(4);
      expect(p.table?.specials.multiattack).toBe(true);
      expect(p.table?.specials.improvedEvasion).toBe(false);
    }
  });

  it("verifies exact CRB Table 3-8 breakpoints from EDL 1 through EDL 20", () => {
    const l1 = getAnimalCompanionTableRow(1)!;
    expect(l1).toMatchObject({
      hitDice: 2,
      baseAttackBonus: 1,
      fortSave: 3,
      refSave: 3,
      willSave: 0,
      naturalArmorBonus: 0,
      strDexBonus: 0,
      bonusTricks: 1,
    });
    const l3 = getAnimalCompanionTableRow(3)!;
    expect(l3.specials.evasion).toBe(true);
    expect(l3.naturalArmorBonus).toBe(2);
    expect(l3.strDexBonus).toBe(1);

    const l6 = getAnimalCompanionTableRow(6)!;
    expect(l6.specials.devotion).toBe(true);
    expect(l6.naturalArmorBonus).toBe(4);
    expect(l6.strDexBonus).toBe(2);

    const l15 = getAnimalCompanionTableRow(15)!;
    expect(l15.hitDice).toBe(12);
    expect(l15.baseAttackBonus).toBe(9);
    expect(l15.specials.improvedEvasion).toBe(true);
    expect(l15.naturalArmorBonus).toBe(10);
    expect(l15.strDexBonus).toBe(5);

    const l20 = getAnimalCompanionTableRow(20)!;
    expect(l20).toMatchObject({
      hitDice: 16,
      baseAttackBonus: 12,
      fortSave: 10,
      refSave: 10,
      willSave: 5,
      naturalArmorBonus: 12,
      strDexBonus: 6,
      bonusTricks: 7,
    });
    expect(getAnimalCompanionTableRow(0)).toBeNull();
    expect(getAnimalCompanionTableRow(21)).toBeNull();

    // CRB Table 3-8 ability score increases at 4, 8, 12, 16 HD (EDL 4, 9, 14, 20)
    expect(getAnimalCompanionTableRow(3)!.abilityScoreIncreases).toBe(0);
    expect(getAnimalCompanionTableRow(4)!.abilityScoreIncreases).toBe(1);
    expect(getAnimalCompanionTableRow(8)!.abilityScoreIncreases).toBe(1);
    expect(getAnimalCompanionTableRow(9)!.abilityScoreIncreases).toBe(2);
    expect(getAnimalCompanionTableRow(13)!.abilityScoreIncreases).toBe(2);
    expect(getAnimalCompanionTableRow(14)!.abilityScoreIncreases).toBe(3);
    expect(getAnimalCompanionTableRow(19)!.abilityScoreIncreases).toBe(3);
    expect(getAnimalCompanionTableRow(20)!.abilityScoreIncreases).toBe(4);
  });

  it("models Paladin Divine Bond mount at L4 (edl=0) vs L5 (edl=5 full Paladin level)", () => {
    const pal4 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "paladin", level: 4 }],
      totalCharacterLevel: 4,
    });
    expect(pal4.hasCompanion).toBe(false);
    expect(pal4.baseEffectiveDruidLevel).toBe(0);
    expect(pal4.effectiveDruidLevel).toBe(0);

    const pal5 = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "paladin", level: 5 }],
      totalCharacterLevel: 5,
    });
    expect(pal5.hasCompanion).toBe(true);
    expect(pal5.baseEffectiveDruidLevel).toBe(5);
    expect(pal5.effectiveDruidLevel).toBe(5);
    expect(pal5.table?.hitDice).toBe(5);
  });

  it("fails closed on unknown companion classes and enforces Int<3 feat & body-slot rules", () => {
    expect(normalizeAnimalCompanionClass("totally_fake_class")).toBeNull();
    const bad = computeAnimalCompanionProfile({
      classLevels: [{ classSlug: "mystery_class", level: 10 }],
      totalCharacterLevel: 10,
    });
    expect(bad.hasCompanion).toBe(false);
    expect(bad.unrecognizedClasses).toEqual(["mystery_class"]);

    expect(isCompanionFeatEligible(2, false)).toBe(false);
    expect(isCompanionFeatEligible(2, true)).toBe(true);
    expect(isCompanionFeatEligible(3, false)).toBe(true);

    // MultiBody.lean parity: Extra Item Slot never unlocks weapon/shield on non-bipeds
    expect(isCompanionBodySlotAllowed("quadruped", "ring", [])).toBe(false);
    expect(isCompanionBodySlotAllowed("quadruped", "ring", ["ring"])).toBe(true);
    expect(isCompanionBodySlotAllowed("vermin", "weapon", ["weapon"])).toBe(false);
    expect(isCompanionBodySlotAllowed("biped", "weapon", [])).toBe(true);
    expect(isCompanionBodySlotAllowed("unknown_form", "ring", ["ring"])).toBe(false);
  });
});

describe("multibody-companion-engine: familiar bond & share spells", () => {
  it("computes exact CRB p. 82 familiar progression, half HP, and better-of sharing", () => {
    const f4 = computeFamiliarProfile({
      masterClassLevels: [{ classSlug: "wizard", level: 4 }],
      masterMaxHp: 1, // floors to 0, clamped min 1
      masterBab: 2,
      masterSaves: { fort: 1, ref: 1, will: 4 },
      baseFamiliarBab: 1,
      baseFamiliarSaves: { fort: 2, ref: 2, will: 0 },
      familiarOwnSkillRanks: 1,
      masterSkillRanks: 4,
      withinArmsReach: false,
    });
    expect(f4.maxHp).toBe(1);
    expect(f4.baseAttackBonus).toBe(2);
    expect(f4.saves).toEqual({ fort: 2, ref: 2, will: 4 });
    expect(f4.effectiveSkillRanks).toBe(4);
    expect(f4.naturalArmorBonus).toBe(2);
    expect(f4.intelligence).toBe(7);
    expect(f4.alertnessActive).toBe(false);
    expect(f4.speakWithMaster).toBe(false);
    expect(f4.spellResistance).toBe(0);

    const f11 = computeFamiliarProfile({
      masterClassLevels: [
        { classSlug: "witch", level: 6 },
        { classSlug: "eldritch-guardian", level: 5 },
      ],
      masterMaxHp: 61,
      masterBab: 8,
      masterSaves: { fort: 6, ref: 3, will: 6 },
      baseFamiliarBab: 1,
      baseFamiliarSaves: { fort: 2, ref: 4, will: 0 },
      withinArmsReach: true,
    });
    expect(f11.effectiveMasterLevel).toBe(11);
    expect(f11.maxHp).toBe(30);
    expect(f11.alertnessActive).toBe(true);
    expect(f11.speakWithMaster).toBe(true);
    expect(f11.spellResistance).toBe(16);
    expect(f11.naturalArmorBonus).toBe(6);
    expect(f11.intelligence).toBe(11);
  });

  it("enforces fail-closed Share Spells scoping and ownership", () => {
    const ok = canShareSpellWithDependent({
      casterId: "pc-1",
      casterAlive: true,
      casterReachFt: 5,
      targetId: "fam-1",
      targetAlive: true,
      targetOwnerId: "pc-1",
      targetHasShareSpells: true,
      spellTargetScope: "you",
      sameClassSpell: true,
      distanceFt: 5,
    });
    expect(ok).toEqual({ allowed: true, blockedReason: null });

    const notOwned = canShareSpellWithDependent({
      casterId: "pc-1",
      casterAlive: true,
      casterReachFt: 5,
      targetId: "fam-2",
      targetAlive: true,
      targetOwnerId: "pc-2",
      targetHasShareSpells: true,
      spellTargetScope: "you",
      sameClassSpell: true,
      distanceFt: 5,
    });
    expect(notOwned.allowed).toBe(false);
    expect(notOwned.blockedReason).toBe("target_not_owned_dependent");

    const badScope = canShareSpellWithDependent({
      casterId: "pc-1",
      casterAlive: true,
      casterReachFt: 5,
      targetId: "fam-1",
      targetAlive: true,
      targetOwnerId: "pc-1",
      targetHasShareSpells: true,
      spellTargetScope: "one_creature",
      sameClassSpell: true,
      distanceFt: 5,
    });
    expect(badScope.allowed).toBe(false);
    expect(badScope.blockedReason).toBe("invalid_share_spells_target_scope");
  });
});

describe("multibody-companion-engine: synthesist fused state & leadership", () => {
  it("enforces Synthesist physical/mental split, temp HP, cure block, armor block, and single action pool", () => {
    const pcStats = { str: 7, dex: 8, con: 8, int: 14, wis: 12, cha: 18 };
    const eidStats = { str: 20, dex: 14, con: 16, int: 7, wis: 10, cha: 11 };

    const legal = evaluateSynthesistFusedState({
      summonerAbilities: pcStats,
      eidolonAbilities: eidStats,
      summonerMaxHp: 40,
      eidolonMaxHp: 35,
      claimedPermanentHp: 40,
      claimedTempHp: 35,
      wearsPhysicalArmorWhileFused: false,
      claimedStandardActionsPerRound: 1,
      healingAttemptKind: "rejuvenate_eidolon",
    });
    expect(legal.legal).toBe(true);
    expect(legal.fusedAbilities).toEqual({
      str: 20,
      dex: 14,
      con: 16,
      int: 14,
      wis: 12,
      cha: 18,
    });
    expect(legal.tempHpHealingAllowed).toBe(true);
    expect(legal.sharedActionPool).toEqual({ standard: 1, move: 1, swift: 1 });

    const illegal = evaluateSynthesistFusedState({
      summonerAbilities: pcStats,
      eidolonAbilities: eidStats,
      summonerMaxHp: 40,
      eidolonMaxHp: 35,
      claimedPermanentHp: 75,
      claimedTempHp: 35,
      wearsPhysicalArmorWhileFused: true,
      claimedArmorAcBonus: 6,
      claimedStandardActionsPerRound: 2,
      healingAttemptKind: "cure_spell",
    });
    expect(illegal.legal).toBe(false);
    expect(illegal.effectiveArmorAcBonus).toBe(0);
    expect(illegal.tempHpHealingAllowed).toBe(false);
    expect(illegal.violations).toContain("eidolon_hp_merged_into_permanent:75>40");
    expect(illegal.violations).toContain("synthesist_cannot_wear_armor_while_fused");
    expect(illegal.violations).toContain("synthesist_exceeds_shared_standard_action:2>1");
    expect(illegal.violations).toContain("cure_spell_cannot_heal_synthesist_temp_hp");

    expect(getEidolonEvolutionPool(10, false)).toBe(14);
    expect(getEidolonEvolutionPool(10, true)).toBe(8);
    expect(getEidolonMaxNaturalAttacks(5)).toBe(4);
  });

  it("blocks Leadership below L7 and derives score / cohort / Table 7-5 follower caps", () => {
    const l6 = evaluateLeadership({
      characterLevel: 6,
      hasLeadershipFeat: true,
      chaMod: 4,
      modifiers: 2,
    });
    expect(l6.eligible).toBe(false);
    expect(l6.legal).toBe(false);
    expect(l6.maxCohortLevel).toBe(0);
    expect(l6.maxFollowersByLevel).toEqual([0, 0, 0, 0, 0, 0]);

    const l7 = evaluateLeadership({
      characterLevel: 7,
      hasLeadershipFeat: true,
      chaMod: 4,
      modifiers: 2,
      claimedCohortLevel: 5,
      claimedFollowers: [10, 1, 0, 0, 0, 0],
    });
    expect(l7.eligible).toBe(true);
    expect(l7.legal).toBe(true);
    expect(l7.derivedScore).toBe(13);
    // Table 7-5 at score 13 gives max cohort 9, capped strictly by charLevel - 2 = 5
    expect(l7.maxCohortLevel).toBe(5);
    expect(l7.maxFollowersByLevel).toEqual([10, 1, 0, 0, 0, 0]);

    const overCap = evaluateLeadership({
      characterLevel: 12,
      hasLeadershipFeat: true,
      chaMod: 5,
      modifiers: 8, // exceeds +6 cap
      claimedCohortLevel: 11, // exceeds 12 - 2 = 10
      claimedFollowers: [100, 0, 0, 0, 0, 0],
    });
    expect(overCap.legal).toBe(false);
    expect(overCap.derivedScore).toBe(23); // 12 + 5 + 6
    expect(overCap.maxCohortLevel).toBe(10);
    expect(overCap.violations).toContain("leadership_modifier_exceeds_cap:8>6");
    expect(overCap.violations).toContain("cohort_level_exceeds_cap:11>10");
    expect(overCap.violations).toContain("followers_tier_1_exceed_cap:100>90");
  });
});

/* -------------------------------------------------------------------------- */
/*  2. Occult Subsystems Engine                                               */
/* -------------------------------------------------------------------------- */

describe("occult-subsystems-engine: kineticist burn, supercharge & KO vs staggered", () => {
  it("matches Lean Tier 4 Supercharge L10 vs L11 and exact OA Table 1-1 burn/round", () => {
    expect(kineticistMaxBurnPerRound(5)).toBe(1);
    expect(kineticistMaxBurnPerRound(6)).toBe(2);
    expect(kineticistMaxBurnPerRound(11)).toBe(3);
    expect(kineticistMaxBurnPerRound(20)).toBe(7);
    expect(kineticistDailyBurnCap(-2)).toBe(1);
    expect(kineticistDailyBurnCap(-4)).toBe(0);

    expect(kineticistGatherPowerReduction("move", 10, true)).toBe(1);
    expect(kineticistGatherPowerReduction("full_round", 10, true)).toBe(2);
    expect(kineticistGatherPowerReduction("full_plus_move", 10, true)).toBe(3);
    expect(kineticistGatherPowerReduction("move", 11, true)).toBe(2);
    expect(kineticistGatherPowerReduction("full_round", 11, true)).toBe(3);
    expect(kineticistGatherPowerReduction("full_plus_move", 11, true)).toBe(5);
    expect(kineticistGatherPowerReduction("full_plus_move", 11, false)).toBe(0);
    expect(normalizeGatherPowerMode("bogus_mode")).toBeNull();
  });

  it("uses characterLevel for nonlethal burn damage and treats nl===hp as staggered LEGAL vs nl>hp KO", () => {
    // Multiclass Kineticist 5 / Fighter 5 (charLevel 10), HP 40, currentBurn 3 -> prospective burn 4 -> NL 40 === HP 40
    const staggered = evaluateKineticistBlast({
      kineticistLevel: 5,
      characterLevel: 10,
      conMod: 4,
      currentHp: 40,
      currentBurn: 3,
      rawInfusionBurn: 2, // infusion spec at L5 = 1 -> 1 net burn
      gatherMode: "none",
    });
    expect(staggered.canUseBlast).toBe(true);
    expect(staggered.nonlethalDamage).toBe(40);
    expect(staggered.isStaggered).toBe(true);
    expect(staggered.isUnconscious).toBe(false);
    expect(staggered.burnNonlethalHealable).toBe(false);

    // HP 39 -> NL 40 > HP 39 -> UNCONSCIOUS & BLOCKED
    const ko = evaluateKineticistBlast({
      kineticistLevel: 5,
      characterLevel: 10,
      conMod: 4,
      currentHp: 39,
      currentBurn: 3,
      rawInfusionBurn: 2,
      gatherMode: "none",
    });
    expect(ko.canUseBlast).toBe(false);
    expect(ko.isUnconscious).toBe(true);
    expect(ko.blockedReason).toBe("burn_nonlethal_ko:40>39");

    // Supercharge at L11 allows full_plus_move to zero out 5 burn cleanly
    const sc11 = evaluateKineticistBlast({
      kineticistLevel: 11,
      conMod: 4,
      currentHp: 120,
      currentBurn: 0,
      rawInfusionBurn: 3, // L11 infusion spec = 3 -> 0
      rawMetakinesisBurn: 3,
      isComposite: true, // +2 -> total 5
      gatherMode: "full_plus_move",
      bothHandsFree: true,
    });
    expect(sc11.canUseBlast).toBe(true);
    expect(sc11.superchargeActive).toBe(true);
    expect(sc11.gatherPowerReduction).toBe(5);
    expect(sc11.netBurn).toBe(0);
  });
});

describe("occult-subsystems-engine: psychic, occultist, mesmerist & medium", () => {
  it("handles Psychic thought +10 DC, centering, Silence/ASF immunity, emotion block & Phrenic pool", () => {
    const uncentered = evaluatePsychicCast({
      psychicLevel: 6,
      spellLevel: 3,
      casterLevel: 6,
      castingStatMod: 4,
      castDefensively: true,
      inSilence: true,
      armorAsfPct: 35,
      centered: false,
      disciplineAbility: "wis",
      wisMod: 3,
      priorPhrenicSpent: 2,
      phrenicPointsToSpend: 2,
    });
    expect(uncentered.canCast).toBe(true);
    expect(uncentered.ignoresSilence).toBe(true);
    expect(uncentered.ignoresAsf).toBe(true);
    expect(uncentered.effectiveAsfPct).toBe(0);
    // base defensive DC 15 + 2*3 = 21; uncentered thought +10 -> 31
    expect(uncentered.thoughtDcPenalty).toBe(10);
    expect(uncentered.concentrationDc).toBe(31);
    expect(uncentered.maxPhrenicPool).toBe(6); // floor(6/2) + 3
    expect(uncentered.phrenicRemainingAfter).toBe(2);

    const centered = evaluatePsychicCast({
      spellLevel: 3,
      casterLevel: 6,
      castingStatMod: 4,
      castDefensively: true,
      centered: true,
    });
    expect(centered.concentrationDc).toBe(21);
    expect(centered.moveActionConsumed).toBe(true);

    const feared = evaluatePsychicCast({
      spellLevel: 3,
      casterLevel: 6,
      castingStatMod: 4,
      activeConditions: ["Shaken"],
    });
    expect(feared.canCast).toBe(false);
    expect(feared.blockedReason).toBe("emotion_component_blocked:shaken");

    const phrenicOver = evaluatePsychicCast({
      psychicLevel: 4,
      spellLevel: 1,
      casterLevel: 4,
      castingStatMod: 3,
      disciplineAbility: "cha",
      chaMod: 2,
      priorPhrenicSpent: 3,
      phrenicPointsToSpend: 2,
    });
    expect(phrenicOver.canCast).toBe(false);
    expect(phrenicOver.maxPhrenicPool).toBe(4);
    expect(phrenicOver.blockedReason).toBe("phrenic_pool_exceeded:5>4");

    // L0 psychic has maxPhrenicPool === 0
    const psy0 = evaluatePsychicCast({
      psychicLevel: 0,
      spellLevel: 0,
      casterLevel: 0,
      castingStatMod: 4,
      disciplineAbility: "wis",
      wisMod: 4,
    });
    expect(psy0.maxPhrenicPool).toBe(0);
  });

  it("enforces Occultist mental focus conservation and rejects unknown/duplicate/over-allocated schools", () => {
    expect(normalizeImplementSchool("Transmutation")).toBe("transmutation");
    expect(normalizeImplementSchool("void_school")).toBeNull();

    // 0 invested focus yields 0 bonus for every single school (no free +1/+2)
    const zeroAlloc = allocateOccultistFocus({
      occultistLevel: 6,
      intMod: 4,
      allocations: [
        { school: "abjuration", points: 0 },
        { school: "conjuration", points: 0 },
        { school: "divination", points: 0 },
        { school: "enchantment", points: 0 },
        { school: "evocation", points: 0 },
        { school: "illusion", points: 0 },
        { school: "necromancy", points: 0 },
        { school: "transmutation", points: 0 },
      ],
    });
    expect(zeroAlloc.legal).toBe(true);
    for (const p of zeroAlloc.resonantPowers) {
      expect(p.resonantBonus).toBe(0);
    }
    expect(zeroAlloc.resonantPowers.find((p) => p.school === "conjuration")?.resonantPowerName).toBe(
      "Casting Focus",
    );

    const ok = allocateOccultistFocus({
      occultistLevel: 6,
      intMod: 4,
      allocations: [
        { school: "transmutation", points: 6 },
        { school: "abjuration", points: 4 },
      ],
    });
    expect(ok.legal).toBe(true);
    expect(ok.totalFocusPool).toBe(10);
    expect(ok.allocatedTotal).toBe(10);
    expect(ok.remainingGenericFocus).toBe(0);
    expect(ok.resonantPowers[0]?.resonantBonus).toBe(4); // Physical Enhancement: min(4, 2*floor(6/3)) = +4
    expect(ok.resonantPowers[1]?.resonantBonus).toBe(2); // Warding Talisman: min(2, floor(4/2)) = +2

    // L1 Illusion Distortion caps at 5% + 5%*floor(1/2) = 5% (never 50%)
    const l1Illusion = allocateOccultistFocus({
      occultistLevel: 1,
      intMod: 9,
      allocations: [{ school: "illusion", points: 10 }],
    });
    expect(l1Illusion.legal).toBe(true);
    expect(l1Illusion.resonantPowers[0]?.resonantBonus).toBe(5);

    const over = allocateOccultistFocus({
      occultistLevel: 6,
      intMod: 4,
      allocations: [
        { school: "transmutation", points: 6 },
        { school: "evocation", points: 5 },
      ],
    });
    expect(over.legal).toBe(false);
    expect(over.violations).toContain("mental_focus_exceeds_pool:11>10");

    const dup = allocateOccultistFocus({
      occultistLevel: 6,
      intMod: 4,
      allocations: [
        { school: "evocation", points: 2 },
        { school: "evocation", points: 2 },
      ],
    });
    expect(dup.legal).toBe(false);
    expect(dup.violations).toContain("duplicate_implement_school:evocation");
  });

  it("evaluates Mesmerist Hypnotic Stare L7 (-2) vs L8 (-3) and Painful Stare L2 (0d6) vs L3 (1d6) & 1/round cap", () => {
    const l2Self = evaluateMesmeristStare({
      mesmeristLevel: 2,
      targetStaredAt: true,
      triggerSource: "mesmerist",
    });
    expect(l2Self.flatBonusDamage).toBe(1);
    expect(l2Self.bonusDamageDiceCount).toBe(0);
    expect(l2Self.expectedPainfulStareDamage).toBe(1);

    const l3Self = evaluateMesmeristStare({
      mesmeristLevel: 3,
      targetStaredAt: true,
      triggerSource: "mesmerist",
    });
    expect(l3Self.flatBonusDamage).toBe(1);
    expect(l3Self.bonusDamageDiceCount).toBe(1);
    expect(l3Self.expectedPainfulStareDamage).toBe(4.5);

    const l7Ally = evaluateMesmeristStare({
      mesmeristLevel: 7,
      targetStaredAt: true,
      triggerSource: "ally",
    });
    expect(l7Ally.willSavePenalty).toBe(-2);
    expect(l7Ally.painfulStareAllowed).toBe(true);
    expect(l7Ally.flatBonusDamage).toBe(3);
    expect(l7Ally.bonusDamageDiceCount).toBe(0);

    const l8Self = evaluateMesmeristStare({
      mesmeristLevel: 8,
      targetStaredAt: true,
      triggerSource: "mesmerist",
    });
    expect(l8Self.willSavePenalty).toBe(-3);
    expect(l8Self.flatBonusDamage).toBe(4);
    expect(l8Self.bonusDamageDiceCount).toBe(2); // floor(8/3) = 2d6
    expect(l8Self.expectedPainfulStareDamage).toBe(11);

    const secondTrigger = evaluateMesmeristStare({
      mesmeristLevel: 8,
      targetStaredAt: true,
      triggerSource: "ally",
      alreadyTriggeredThisRound: true,
    });
    expect(secondTrigger.painfulStareAllowed).toBe(false);
    expect(secondTrigger.blockedReason).toBe("painful_stare_once_per_round_cap");
  });

  it("locks Medium player control strictly at spirit influence >= 5 and scales Influence Penalty to -spiritBonus (OA pp. 30-35)", () => {
    expect(normalizeMediumSpirit("Champion")).toBe("champion");
    expect(normalizeMediumSpirit("nonexistent")).toBeNull();

    const inf4 = evaluateMediumSpirit({
      mediumLevel: 8,
      spirit: "champion",
      currentInfluence: 3,
      influenceDelta: 1,
    });
    expect(inf4.legal).toBe(true);
    expect(inf4.influenceAfter).toBe(4);
    expect(inf4.spiritBonus).toBe(3); // +1 L1, +2 L4, +3 L8
    expect(inf4.spiritPenaltyActive).toBe(true);
    expect(inf4.spiritPenalty).toBe(-3); // -spiritBonus, not hardcoded -2
    expect(inf4.npcTakeoverLocked).toBe(false);
    expect(inf4.playerHasControl).toBe(true);

    const inf5 = evaluateMediumSpirit({
      mediumLevel: 8,
      spirit: "champion",
      currentInfluence: 4,
      influenceDelta: 1,
    });
    expect(inf5.influenceAfter).toBe(5);
    expect(inf5.spiritPenalty).toBe(-3);
    expect(inf5.npcTakeoverLocked).toBe(true);
    expect(inf5.playerHasControl).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  3. Prestige Classes & Fractional Multiclass (PU p. 96)                    */
/* -------------------------------------------------------------------------- */

describe("prestige-and-fractional: PU p. 96 exact integer-rational math", () => {
  it("avoids IEEE 754 drift (3 poor saves = 1 exact) and adds good-save +2 strictly ONCE", () => {
    // 3x 1-level classes with poor Will: 3 * (1/3) = 6/6 = 1 exact!
    // All 3 have good Fort: +2 ONCE + 3 * (1/2) = 12/6 + 9/6 = 21/6 = 3 (vs standard 6!)
    const res = computeFractionalBaseBonuses([
      { classSlug: "fighter", level: 1, babRate: "high", fortRate: "good", refRate: "poor", willRate: "poor" },
      { classSlug: "barbarian", level: 1, babRate: "high", fortRate: "good", refRate: "poor", willRate: "poor" },
      { classSlug: "cavalier", level: 1, babRate: "high", fortRate: "good", refRate: "poor", willRate: "poor" },
    ]);
    expect(res.fractionalBab).toBe(3);
    expect(res.fractionalSaveRationals.will).toEqual({ numerator: 6, denominator: 6 });
    expect(res.fractionalSaves.will).toBe(1);
    expect(res.fractionalSaveRationals.fort).toEqual({ numerator: 21, denominator: 6 });
    expect(res.fractionalSaves.fort).toBe(3);
    expect(res.standardSaves.fort).toBe(6);
    expect(res.saveGoodClassCounts.fort).toBe(3);
    expect(res.goodSaveOneTimeBonusApplied.fort).toBe(true);
    expect(res.goodSaveOneTimeBonusApplied.will).toBe(false);

    // Classic Cleric 1 / Wizard 1 / Rogue 1 / Druid 1:
    // 3 * (3/4) + 1 * (2/4) = 11/4 = +2 BAB (vs standard 0!)
    const quad = computeFractionalBaseBonuses([
      { classSlug: "cleric", level: 1, babRate: "med", fortRate: "good", refRate: "poor", willRate: "good" },
      { classSlug: "wizard", level: 1, babRate: "low", fortRate: "poor", refRate: "poor", willRate: "good" },
      { classSlug: "rogue", level: 1, babRate: "med", fortRate: "poor", refRate: "good", willRate: "poor" },
      { classSlug: "druid", level: 1, babRate: "med", fortRate: "good", refRate: "poor", willRate: "good" },
    ]);
    expect(quad.fractionalBabRational).toEqual({ numerator: 11, denominator: 4 });
    expect(quad.fractionalBab).toBe(2);
    expect(quad.standardBab).toBe(0);
    expect(quad.babDelta).toBe(2);
  });
});

describe("prestige-and-fractional: 14-class catalog, single-target binding & Prestigious Spellcaster", () => {
  it("contains all 14 core/iconic PF1e prestige classes with exact dead-level schedules", () => {
    expect(PRESTIGE_CLASS_IDS.length).toBe(14);
    expect(normalizePrestigeClassId("Eldritch Knight")).toBe("eldritch_knight");
    expect(normalizePrestigeClassId("fake_prestige")).toBeNull();

    expect(PRESTIGE_CLASS_CATALOG.eldritch_knight!.deadLevels).toEqual([1]);
    expect(PRESTIGE_CLASS_CATALOG.dragon_disciple!.deadLevels).toEqual([1, 5, 9]);
    expect(PRESTIGE_CLASS_CATALOG.arcane_archer!.deadLevels).toEqual([1, 5, 9]);
    expect(PRESTIGE_CLASS_CATALOG.mystic_theurge!.deadLevels).toEqual([]);
    expect(PRESTIGE_CLASS_CATALOG.arcane_trickster!.deadLevels).toEqual([]);
    expect(PRESTIGE_CLASS_CATALOG.assassin!.castingMode).toBe("none");
    expect(PRESTIGE_CLASS_CATALOG.duelist!.castingMode).toBe("none");
    expect(PRESTIGE_CLASS_CATALOG.shadowdancer!.castingMode).toBe("none");
  });

  it("rejects dual arcane binding on single-target prestige classes and allows 1+1 on Mystic Theurge", () => {
    const dualArcaneAttempt = evaluatePrestigeClassProgression({
      candidate: {
        bab: 3,
        alignment: "NG",
        skillRanks: { knowledge_arcana: 5 },
        feats: ["martial_weapon_proficiency"],
        castingClasses: [
          { classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3 },
          { classSlug: "sorcerer", tradition: "arcane", baseLevels: 1, maxSpellLevel: 1, isSpontaneous: true },
        ],
      },
      advancement: {
        prestigeClassId: "eldritch_knight",
        prestigeLevels: 5,
        boundTargetClasses: ["wizard", "sorcerer"],
      },
    });
    expect(dualArcaneAttempt.legal).toBe(false);
    expect(dualArcaneAttempt.bindingIssues).toContain(
      "single_target_prestige_requires_exactly_1_class:got_2",
    );

    const mtOk = evaluatePrestigeClassProgression({
      candidate: {
        bab: 3,
        alignment: "LN",
        skillRanks: { knowledge_arcana: 3, knowledge_religion: 3 },
        feats: [],
        castingClasses: [
          { classSlug: "wizard", tradition: "arcane", baseLevels: 3, maxSpellLevel: 2 },
          { classSlug: "cleric", tradition: "divine", baseLevels: 3, maxSpellLevel: 2 },
        ],
      },
      advancement: {
        prestigeClassId: "mystic_theurge",
        prestigeLevels: 6,
        boundTargetClasses: ["wizard", "cleric"],
      },
    });
    expect(mtOk.legal).toBe(true);
    expect(mtOk.advancementsByTargetClass).toEqual({ wizard: 6, cleric: 6 });
  });

  it("binds Prestigious Spellcaster strictly to the favored prestige class's dead levels", () => {
    const ekWithPs = evaluatePrestigeClassProgression({
      candidate: {
        bab: 3,
        alignment: "CG",
        skillRanks: {},
        feats: ["martial_weapon_proficiency", "favored_prestige_class", "prestigious_spellcaster"],
        castingClasses: [
          { classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3 },
        ],
      },
      advancement: {
        prestigeClassId: "eldritch_knight",
        prestigeLevels: 5,
        boundTargetClasses: ["wizard"],
      },
      favoredPrestigeClass: "eldritch_knight",
      prestigiousSpellcasterCount: 1,
    });
    expect(ekWithPs.legal).toBe(true);
    expect(ekWithPs.baseAdvancementLevels).toBe(4);
    expect(ekWithPs.deadLevelsTaken).toEqual([1]);
    expect(ekWithPs.deadLevelsRecovered).toBe(1);
    expect(ekWithPs.totalAdvancementLevels).toBe(5);
    expect(ekWithPs.advancementsByTargetClass).toEqual({ wizard: 5 });

    // Wrong favored prestige class rejected
    const wrongFav = evaluatePrestigeClassProgression({
      candidate: {
        bab: 3,
        alignment: "CG",
        skillRanks: {},
        feats: ["martial_weapon_proficiency", "favored_prestige_class", "prestigious_spellcaster"],
        castingClasses: [
          { classSlug: "wizard", tradition: "arcane", baseLevels: 5, maxSpellLevel: 3 },
        ],
      },
      advancement: {
        prestigeClassId: "eldritch_knight",
        prestigeLevels: 5,
        boundTargetClasses: ["wizard"],
      },
      favoredPrestigeClass: "dragon_disciple",
      prestigiousSpellcasterCount: 1,
    });
    expect(wrongFav.legal).toBe(false);
    expect(wrongFav.bindingIssues[0]).toContain("prestigious_spellcaster_requires_matching_favored_prestige_class");

    // Exceeding dead levels actually taken (Dragon Disciple L4 only has 1 dead level: L1)
    const tooManyPs = evaluatePrestigeClassProgression({
      candidate: {
        bab: 3,
        alignment: "N",
        skillRanks: { knowledge_arcana: 5 },
        feats: ["favored_prestige_class", "prestigious_spellcaster"],
        castingClasses: [
          { classSlug: "sorcerer", tradition: "arcane", baseLevels: 5, maxSpellLevel: 2, isSpontaneous: true },
        ],
      },
      advancement: {
        prestigeClassId: "dragon_disciple",
        prestigeLevels: 4,
        boundTargetClasses: ["sorcerer"],
      },
      favoredPrestigeClass: "dragon_disciple",
      prestigiousSpellcasterCount: 2,
    });
    expect(tooManyPs.legal).toBe(false);
    expect(tooManyPs.bindingIssues).toContain("prestigious_spellcaster_exceeds_dead_levels:2>1");
  });

  it("fails closed on unknown alignments in prestige entry prerequisites", () => {
    const bogus = evaluatePrestigeClassProgression({
      candidate: {
        bab: 3,
        alignment: "bogus",
        skillRanks: { disable_device: 4, escape_artist: 4, knowledge_arcana: 4 },
        feats: [],
        sneakAttackDice: 2,
        castingClasses: [
          { classSlug: "wizard", tradition: "arcane", baseLevels: 3, maxSpellLevel: 2 },
        ],
      },
      advancement: {
        prestigeClassId: "arcane_trickster",
        prestigeLevels: 3,
        boundTargetClasses: ["wizard"],
      },
    });
    expect(bogus.legal).toBe(false);
    expect(bogus.entryEligible).toBe(false);
    expect(bogus.entryIssues).toContain("alignment_fails:bogus:non_lawful");
  });
});
