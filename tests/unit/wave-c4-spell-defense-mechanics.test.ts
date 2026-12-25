/**
 * Wave C4 (Part 1) Test Suite: Pure-TS Spell Defense, Concealment, Mirror Image,
 * Protective Buffs, Spell Turning & Persistent Hazard AoE Mechanics Engine.
 *
 * Pairs every positive PF1e RAW test with an adversarial negative / boundary /
 * non-stacking / fail-closed assertion.
 */

import { describe, expect, it } from "vitest";

import { createSequenceRng } from "../../module/combat-next/damage-pipeline";
import {
  SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED,
  WALL_OF_FORCE_COUNTERS,
  computeMirrorImageCount,
  computeSpellTurningLevels,
  evaluateConcealmentMissChance,
  evaluateMirrorImageHit,
  evaluateSpellDefenseProtections,
  evaluateSpellHazardZone,
  evaluateSpellTurning,
  normalizeAlignmentKey,
  normalizeAttackMode,
  normalizeConcealmentSourceKind,
  normalizeHazardZoneKind,
  normalizeWallOfForceCounter,
  parseAlignmentAxes,
} from "../../module/combat-next/spell-defense-mechanics";

describe("Wave C4 Part 1: Fail-Closed Normalizers & Provenance", () => {
  it("keeps original_book_verified strictly false", () => {
    expect(SPELL_DEFENSE_ORIGINAL_BOOK_VERIFIED).toBe(false);
  });

  it("normalizes known keys across spaces/hyphens/underscores/camelCase and fails closed on unknown strings", () => {
    expect(normalizeConcealmentSourceKind("magical darkness")).toBe("magicalDarkness");
    expect(normalizeConcealmentSourceKind("magical_darkness")).toBe("magicalDarkness");
    expect(normalizeConcealmentSourceKind("magical-darkness")).toBe("magicalDarkness");
    expect(normalizeConcealmentSourceKind("magicalDarkness")).toBe("magicalDarkness");
    expect(normalizeConcealmentSourceKind("deeper darkness")).toBe("magicalDarkness");
    expect(normalizeConcealmentSourceKind("entropic_shield")).toBe("entropicShield");
    expect(normalizeConcealmentSourceKind("mystery-mist")).toBeNull();
    expect(normalizeConcealmentSourceKind("")).toBeNull();

    expect(normalizeAttackMode("Melee")).toBe("melee");
    expect(normalizeAttackMode("area")).toBe("area");
    expect(normalizeAttackMode("orbital")).toBeNull();

    expect(normalizeAlignmentKey("Lawful")).toBe("law");
    expect(normalizeAlignmentKey("chaotic")).toBe("chaos");
    expect(normalizeAlignmentKey("neutral")).toBeNull();

    expect(parseAlignmentAxes("CE")).toEqual(["chaos", "evil"]);
    expect(parseAlignmentAxes("lawful good")).toEqual(["law", "good"]);
    expect(parseAlignmentAxes(["neutral", "bogus"])).toEqual([]);

    expect(normalizeHazardZoneKind("Black Tentacles")).toBe("black-tentacles");
    expect(normalizeHazardZoneKind("Evard's Black Tentacles")).toBe("black-tentacles");
    expect(normalizeHazardZoneKind("Evard’s Black Tentacles")).toBe("black-tentacles");
    expect(normalizeHazardZoneKind("wall_of_force")).toBe("wall-of-force");
    expect(normalizeHazardZoneKind("wallOfFire")).toBe("wall-of-fire");
    expect(normalizeHazardZoneKind("prismatic-pizza")).toBeNull();

    expect(normalizeWallOfForceCounter("Rod of Cancellation")).toBe("rod-of-cancellation");
    expect(normalizeWallOfForceCounter("Mage's Disjunction")).toBe("mage-disjunction");
    expect(normalizeWallOfForceCounter("Mage’s Disjunction")).toBe("mage-disjunction");
    expect(normalizeWallOfForceCounter("mages disjunction")).toBe("mage-disjunction");
    expect(normalizeWallOfForceCounter("fireball")).toBeNull();
  });
});

describe("Wave C4 Part 1: Concealment & Miss Chance (CRB p. 197)", () => {
  it("enforces strict max-wins non-stacking across Blur + Invisibility + Dim Light", () => {
    const result = evaluateConcealmentMissChance({
      sources: [
        { kind: "blur" },
        { kind: "invisibility" },
        { kind: "dimLight" },
      ],
      attackMode: "melee",
    });

    // Never sums 20 + 50 + 20 = 90%; takes strict max = 50%.
    expect(result.effectiveMissChance).toBe(50);
    expect(result.dominantSource).toBe("invisibility");
    expect(result.effectiveProbabilityAfterBlindFight).toBeCloseTo(0.5, 6);
    expect(result.missed).toBeNull();
    expect(result.original_book_verified).toBe(false);
  });

  it("ignores all concealment and blindness on area attacks", () => {
    const result = evaluateConcealmentMissChance({
      sources: [{ kind: "displacement" }, { kind: "magicalDarkness" }, { kind: "blink" }],
      attackMode: "area",
      counters: { attackerBlinded: true },
    });

    expect(result.effectiveMissChance).toBe(0);
    expect(result.dominantSource).toBeNull();
    expect(result.missed).toBe(false);
  });

  it("distinguishes True Seeing, See Invisibility, Glitterdust, and Blindsight bypass matrices", () => {
    // True Seeing pierces blur, displacement, invisibility, and magical darkness.
    const trueSeeingResult = evaluateConcealmentMissChance({
      sources: [
        { kind: "blur" },
        { kind: "displacement" },
        { kind: "invisibility" },
        { kind: "magicalDarkness" },
      ],
      attackMode: "melee",
      counters: { trueSeeing: true },
    });
    expect(trueSeeingResult.effectiveMissChance).toBe(0);
    expect(trueSeeingResult.missed).toBe(false);

    // True Seeing does NOT pierce non-illusion custom fog/smoke concealment.
    const trueSeeingFog = evaluateConcealmentMissChance({
      sources: [{ kind: "customPercent", percent: 35, label: "Dense Fog" }],
      attackMode: "ranged",
      counters: { trueSeeing: true },
    });
    expect(trueSeeingFog.effectiveMissChance).toBe(35);

    // See Invisibility pierces invisibility, NOT blur, displacement, or darkness.
    const seeInvisOnly = evaluateConcealmentMissChance({
      sources: [{ kind: "invisibility" }],
      attackMode: "melee",
      counters: { seeInvisibility: true },
    });
    expect(seeInvisOnly.effectiveMissChance).toBe(0);

    const seeInvisVsBlur = evaluateConcealmentMissChance({
      sources: [{ kind: "invisibility" }, { kind: "blur" }],
      attackMode: "melee",
      counters: { seeInvisibility: true },
    });
    expect(seeInvisVsBlur.effectiveMissChance).toBe(20);
    expect(seeInvisVsBlur.dominantSource).toBe("blur");

    const seeInvisVsDisplacement = evaluateConcealmentMissChance({
      sources: [{ kind: "displacement" }],
      attackMode: "melee",
      counters: { seeInvisibility: true },
    });
    expect(seeInvisVsDisplacement.effectiveMissChance).toBe(50);

    const seeInvisVsDarkness = evaluateConcealmentMissChance({
      sources: [{ kind: "darkness" }],
      attackMode: "melee",
      counters: { seeInvisibility: true },
    });
    expect(seeInvisVsDarkness.effectiveMissChance).toBe(50);

    // Glitterdust/Faerie Fire negates invisibility ONLY (not blur or darkness).
    const glitterInvis = evaluateConcealmentMissChance({
      sources: [{ kind: "invisibility" }],
      attackMode: "ranged",
      counters: { targetGlitterdustedOrFaerieFired: true },
    });
    expect(glitterInvis.effectiveMissChance).toBe(0);

    const glitterBlur = evaluateConcealmentMissChance({
      sources: [{ kind: "invisibility" }, { kind: "blur" }],
      attackMode: "ranged",
      counters: { targetGlitterdustedOrFaerieFired: true },
    });
    expect(glitterBlur.effectiveMissChance).toBe(20);

    // Blindsight pierces ALL visual/darkness/illusion/custom concealment,
    // but NOT Entropic Shield (chaotic ranged deflection field, CRB p. 278).
    const blindsightResult = evaluateConcealmentMissChance({
      sources: [
        { kind: "blur" },
        { kind: "displacement" },
        { kind: "invisibility" },
        { kind: "magicalDarkness" },
        { kind: "customPercent", percent: 50 },
      ],
      attackMode: "ranged",
      counters: { blindsight: true, attackerBlinded: true },
    });
    expect(blindsightResult.effectiveMissChance).toBe(0);

    const blindsightVsEntropicShield = evaluateConcealmentMissChance({
      sources: [{ kind: "entropicShield" }],
      attackMode: "ranged",
      counters: { blindsight: true },
    });
    expect(blindsightVsEntropicShield.effectiveMissChance).toBe(20);
    expect(blindsightVsEntropicShield.dominantSource).toBe("entropicShield");
  });

  it("enforces Blink 50% / 20% ethereal / 0% Force + see invisible or ethereal, and blocks Blind-Fight on Blink", () => {
    // Default Blink: 50%.
    expect(
      evaluateConcealmentMissChance({ sources: [{ kind: "blink" }], attackMode: "melee" })
        .effectiveMissChance,
    ).toBe(50);

    // Blind-Fight does NOT reroll Blink ethereal miss chance (CRB p. 249).
    const blinkBlindFight = evaluateConcealmentMissChance({
      sources: [{ kind: "blink" }],
      attackMode: "melee",
      counters: { blindFight: true },
      rng: createSequenceRng([15]),
    });
    expect(blinkBlindFight.blindFightEligible).toBe(false);
    expect(blinkBlindFight.blindFightReroll).toBeNull();
    expect(blinkBlindFight.effectiveProbabilityAfterBlindFight).toBeCloseTo(0.5, 6);
    expect(blinkBlindFight.missed).toBe(true);

    // True Seeing / See Invisibility / See Ethereal leave 20% ethereal Blink (CRB p. 249).
    for (const counters of [
      { trueSeeing: true },
      { seeInvisibility: true },
      { seeEthereal: true },
    ]) {
      const res = evaluateConcealmentMissChance({
        sources: [{ kind: "blink" }],
        attackMode: "melee",
        counters,
      });
      expect(res.effectiveMissChance).toBe(20);
    }

    // CRB p. 249 & Bestiary 1 p. 298: Blindsight cannot perceive ethereal creatures; Blink remains 50%.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "blink" }],
        attackMode: "melee",
        counters: { blindsight: true },
      }).effectiveMissChance,
    ).toBe(50);

    // Blink visual concealment overlaps with Blur/Displacement via max-wins, while Blink's 20% ethereal
    // phase miss chance combines independently (CRB p. 249): Blur 20% + Blink = 50%, Displacement 50% + Blink = 60%!
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "blur" }, { kind: "blink" }],
        attackMode: "melee",
      }).effectiveMissChance,
    ).toBe(50);
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "displacement" }, { kind: "blink" }],
        attackMode: "melee",
      }).effectiveMissChance,
    ).toBe(60);

    // Force + see invisible or ethereal drops Blink to 0%.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "blink" }],
        attackMode: "force",
        counters: { seeInvisibility: true },
      }).effectiveMissChance,
    ).toBe(0);

    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "blink" }],
        attackMode: "force",
        counters: { seeEthereal: true },
      }).effectiveMissChance,
    ).toBe(0);

    // Force WITHOUT seeing invisible/ethereal drops Blink to 20% (CRB p. 249: visual miss chance remains).
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "blink" }],
        attackMode: "force",
      }).effectiveMissChance,
    ).toBe(20);

    // Blindsight alone cannot see ethereal creatures: Force + blindsight remains 20%.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "blink" }],
        attackMode: "force",
        counters: { blindsight: true },
      }).effectiveMissChance,
    ).toBe(20);
  });

  it("handles darkness vision tiers, Entropic Shield ranged-only, and Seeking weapon ranged-only", () => {
    // Low-light vision pierces dimLight only, not darkness.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "dimLight" }],
        attackMode: "melee",
        counters: { lowLightVision: true },
      }).effectiveMissChance,
    ).toBe(0);
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "darkness" }],
        attackMode: "melee",
        counters: { lowLightVision: true },
      }).effectiveMissChance,
    ).toBe(50);

    // Darkvision pierces mundane dimLight/darkness, NOT magicalDarkness.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "darkness" }],
        attackMode: "melee",
        counters: { darkvision: true },
      }).effectiveMissChance,
    ).toBe(0);
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "magicalDarkness" }],
        attackMode: "melee",
        counters: { darkvision: true },
      }).effectiveMissChance,
    ).toBe(50);

    // See in Darkness pierces magicalDarkness.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "magicalDarkness" }],
        attackMode: "melee",
        counters: { seeInDarkness: true },
      }).effectiveMissChance,
    ).toBe(0);

    // Entropic Shield applies to ranged attacks ONLY, not melee, and not pierced by True Seeing.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "entropicShield" }],
        attackMode: "melee",
      }).effectiveMissChance,
    ).toBe(0);
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "entropicShield" }],
        attackMode: "ranged",
        counters: { trueSeeing: true },
      }).effectiveMissChance,
    ).toBe(20);

    // Seeking weapon negates concealment on ranged, NOT on melee.
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "displacement" }, { kind: "entropicShield" }],
        attackMode: "ranged",
        counters: { seekingWeapon: true },
      }).effectiveMissChance,
    ).toBe(0);
    expect(
      evaluateConcealmentMissChance({
        sources: [{ kind: "displacement" }],
        attackMode: "melee",
        counters: { seekingWeapon: true },
      }).effectiveMissChance,
    ).toBe(50);
  });

  it("imposes 50% miss chance for attackerBlinded unless blindsight and rerolls once for melee Blind-Fight", () => {
    const blindMeleeMissThenHit = evaluateConcealmentMissChance({
      sources: [],
      attackMode: "melee",
      counters: { attackerBlinded: true, blindFight: true },
      rng: createSequenceRng([12, 74]),
    });
    expect(blindMeleeMissThenHit.effectiveMissChance).toBe(50);
    expect(blindMeleeMissThenHit.blindFightEligible).toBe(true);
    expect(blindMeleeMissThenHit.effectiveProbabilityAfterBlindFight).toBeCloseTo(0.25, 6);
    expect(blindMeleeMissThenHit.roll).toBe(12);
    expect(blindMeleeMissThenHit.blindFightReroll).toBe(74);
    expect(blindMeleeMissThenHit.missed).toBe(false);

    // Adversarial: Blind-Fight does NOT trigger on ranged attacks.
    const blindRanged = evaluateConcealmentMissChance({
      sources: [{ kind: "displacement" }],
      attackMode: "ranged",
      counters: { blindFight: true },
      rng: createSequenceRng([25]),
    });
    expect(blindRanged.blindFightEligible).toBe(false);
    expect(blindRanged.effectiveProbabilityAfterBlindFight).toBeCloseTo(0.5, 6);
    expect(blindRanged.blindFightReroll).toBeNull();
    expect(blindRanged.missed).toBe(true);
  });
});

describe("Wave C4 Part 1: Mirror Image (CRB p. 314)", () => {
  it("computes image counts clamped to [1, 8] with d4 clamped to [1, 4]", () => {
    expect(computeMirrorImageCount(3, 1)).toBe(2); // 1 + floor(3/3) = 2
    expect(computeMirrorImageCount(6, 4)).toBe(6); // 4 + floor(6/3) = 6
    expect(computeMirrorImageCount(15, 4)).toBe(8); // capped at 8 (4 + 5 -> 8)
    expect(computeMirrorImageCount(1, 0)).toBe(1); // d4 clamped to 1
    expect(computeMirrorImageCount(1, 9)).toBe(4); // d4 clamped to 4
  });

  it("rolls 1..(images + 1) on hit and pops figments on 2..N while leaving images on 1", () => {
    // 10 passed in gets capped to 8 -> dieSides = 9.
    const pop = evaluateMirrorImageHit({
      currentImages: 10,
      attackHitsTargetAc: true,
      rng: createSequenceRng([5]),
    });
    expect(pop.imagesBefore).toBe(8);
    expect(pop.dieSides).toBe(9);
    expect(pop.roll).toBe(5);
    expect(pop.outcome).toBe("hits-image");
    expect(pop.imagesRemaining).toBe(7);
    expect(pop.imagesDestroyed).toBe(1);
    expect(pop.popped).toBe(true);

    const hitReal = evaluateMirrorImageHit({
      currentImages: 3,
      attackHitsTargetAc: true,
      rng: createSequenceRng([1]),
    });
    expect(hitReal.dieSides).toBe(4);
    expect(hitReal.outcome).toBe("hits-real");
    expect(hitReal.imagesRemaining).toBe(3);
    expect(hitReal.imagesDestroyed).toBe(0);
    expect(hitReal.popped).toBe(false);
  });

  it("pops an image on near-miss <= 5 and misses completely on > 5", () => {
    const nearMissBoundary = evaluateMirrorImageHit({
      currentImages: 4,
      attackHitsTargetAc: false,
      missMargin: 5,
    });
    expect(nearMissBoundary.outcome).toBe("near-miss-pops-image");
    expect(nearMissBoundary.imagesRemaining).toBe(3);
    expect(nearMissBoundary.imagesDestroyed).toBe(1);

    const farMiss = evaluateMirrorImageHit({
      currentImages: 4,
      attackHitsTargetAc: false,
      missMargin: 6,
    });
    expect(farMiss.outcome).toBe("miss-all");
    expect(farMiss.imagesRemaining).toBe(4);
    expect(farMiss.imagesDestroyed).toBe(0);
  });

  it("bypasses Mirror Image for 0 images, AoE, Magic Missile, True Seeing, Blindsight, and closed eyes (with concealment handoff)", () => {
    const cases = [
      { input: { currentImages: 0, attackHitsTargetAc: true }, reason: "no-images", handoff: false },
      { input: { currentImages: 4, attackHitsTargetAc: true, isAreaEffect: true }, reason: "area-effect", handoff: false },
      { input: { currentImages: 4, attackHitsTargetAc: true, isMagicMissile: true }, reason: "magic-missile", handoff: false },
      { input: { currentImages: 4, attackHitsTargetAc: true, attackerHasTrueSeeing: true }, reason: "true-seeing", handoff: false },
      { input: { currentImages: 4, attackHitsTargetAc: true, attackerHasBlindsight: true }, reason: "blindsight", handoff: false },
      {
        input: { currentImages: 4, attackHitsTargetAc: true, attackerEyesClosedOrBlinded: true },
        reason: "attacker-eyes-closed-or-blinded",
        handoff: true,
      },
    ] as const;

    for (const c of cases) {
      const res = evaluateMirrorImageHit(c.input);
      expect(res.outcome).toBe("bypassed-hits-real");
      expect(res.bypassReason).toBe(c.reason);
      expect(res.imagesRemaining).toBe(c.input.currentImages);
      expect(res.requiresConcealmentHandoff).toBe(c.handoff);
    }

    // Adversarial P1-02: miss with bypass preserves bypassReason and returns miss-all (never bypassed-hits-real or near-miss pop).
    const missWithTrueSeeing = evaluateMirrorImageHit({
      currentImages: 4,
      attackHitsTargetAc: false,
      missMargin: 2,
      attackerHasTrueSeeing: true,
    });
    expect(missWithTrueSeeing.outcome).toBe("miss-all");
    expect(missWithTrueSeeing.bypassReason).toBe("true-seeing");
    expect(missWithTrueSeeing.imagesRemaining).toBe(4);
    expect(missWithTrueSeeing.imagesDestroyed).toBe(0);

    // Adversarial P1-02: closed eyes paired with blindsight/AoE/Magic Missile must NOT request concealment handoff.
    for (const override of [
      { attackerHasBlindsight: true },
      { isAreaEffect: true },
      { isMagicMissile: true },
    ]) {
      const res = evaluateMirrorImageHit({
        currentImages: 4,
        attackHitsTargetAc: true,
        attackerEyesClosedOrBlinded: true,
        ...override,
      });
      expect(res.requiresConcealmentHandoff).toBe(false);
    }
  });
});

describe("Wave C4 Part 1: Protective Buff Immunities & Non-Stacking", () => {
  it("grants Freedom of Movement, Death Ward, Mind Blank, and True Seeing flags accurately", () => {
    const res = evaluateSpellDefenseProtections({
      freedomOfMovement: true,
      deathWard: true,
      mindBlank: true,
      trueSeeing: true,
      existingResistanceSaveBonus: 5,
    });

    expect(res.freedomOfMovement).toEqual({
      active: true,
      blocksGrapple: true,
      blocksParalysis: true,
      blocksEntangleWeb: true,
      ignoresDifficultTerrain: true,
    });
    expect(res.deathWard).toEqual({
      active: true,
      blocksDeathEffects: false,
      blocksEnergyDrain: true,
      blocksNegativeEnergy: true,
      moraleBonusVsDeathEffects: 4,
      moraleBonusVsNegativeEnergy: 0,
    });
    expect(res.mindBlank).toEqual({
      active: true,
      blocksMindAffecting: false,
      blocksInfoDivination: true,
      resistanceBonusVsMindAffecting: 8,
      effectiveResistanceBonusVsMindAffecting: 8,
      resistanceBonusAddedVsMindAffecting: 3, // +8 vs existing +5 resistance -> +3 delta
    });
    expect(res.trueSeeing).toEqual({
      active: true,
      piercesIllusions: true,
      piercesPolymorph: true,
      piercesMagicalDarkness: true,
    });
  });

  it("enforces Protection from Alignment matching and non-stacking deflection/resistance bonuses", () => {
    // Matching CE attacker vs Protection from Evil with Ring +3 and Cloak +1.
    const match = evaluateSpellDefenseProtections({
      protectionFromAlignment: ["evil"],
      sourceAlignment: "CE",
      existingDeflectionAcBonus: 3,
      existingResistanceSaveBonus: 1,
    });
    expect(match.protectionFromAlignment.matchesSourceAlignment).toBe(true);
    expect(match.protectionFromAlignment.deflectionAcBonus).toBe(2);
    expect(match.protectionFromAlignment.effectiveDeflectionAcBonus).toBe(3); // non-stacking max(3, 2)
    expect(match.protectionFromAlignment.deflectionAcBonusAdded).toBe(0);
    expect(match.protectionFromAlignment.resistanceSaveBonus).toBe(2);
    expect(match.protectionFromAlignment.effectiveResistanceSaveBonus).toBe(2); // max(1, 2)
    expect(match.protectionFromAlignment.resistanceSaveBonusAdded).toBe(1);
    expect(match.protectionFromAlignment.blocksMentalControl).toBe(true);
    expect(match.protectionFromAlignment.blocksSummonedNaturalAttacks).toBe(true);

    // Adversarial: LG attacker does NOT trigger Protection from Evil.
    const nonMatch = evaluateSpellDefenseProtections({
      protectionFromAlignment: ["evil"],
      sourceAlignment: "LG",
    });
    expect(nonMatch.protectionFromAlignment.matchesSourceAlignment).toBe(false);
    expect(nonMatch.protectionFromAlignment.deflectionAcBonus).toBe(0);
    expect(nonMatch.protectionFromAlignment.resistanceSaveBonus).toBe(0);
    expect(nonMatch.protectionFromAlignment.blocksMentalControl).toBe(false);
    expect(nonMatch.protectionFromAlignment.blocksSummonedNaturalAttacks).toBe(false);

    // Adversarial P1-03: inactive Mind Blank does NOT leak Protection from Alignment +2 resistance.
    const noMbWithProt = evaluateSpellDefenseProtections({
      mindBlank: false,
      protectionFromAlignment: ["evil"],
      sourceAlignment: "CE",
      existingResistanceSaveBonus: 0,
    });
    expect(noMbWithProt.mindBlank.resistanceBonusVsMindAffecting).toBe(0);
    expect(noMbWithProt.mindBlank.effectiveResistanceBonusVsMindAffecting).toBe(0);
    expect(noMbWithProt.mindBlank.resistanceBonusAddedVsMindAffecting).toBe(0);
    expect(noMbWithProt.protectionFromAlignment.resistanceSaveBonusAdded).toBe(2);

    // Both active: Mind Blank adds +6 over Protection's +2 (never double-counts +2).
    const bothActive = evaluateSpellDefenseProtections({
      mindBlank: true,
      protectionFromAlignment: ["evil"],
      sourceAlignment: "CE",
      existingResistanceSaveBonus: 0,
    });
    expect(bothActive.protectionFromAlignment.resistanceSaveBonusAdded).toBe(2);
    expect(bothActive.mindBlank.effectiveResistanceBonusVsMindAffecting).toBe(8);
    expect(bothActive.mindBlank.resistanceBonusAddedVsMindAffecting).toBe(6);
  });
});

describe("Wave C4 Part 1: Spell Turning (CRB p. 346)", () => {
  it("computes 1d4 + 6 levels clamped to [7, 10]", () => {
    expect(computeSpellTurningLevels(0)).toBe(7);
    expect(computeSpellTurningLevels(1)).toBe(7);
    expect(computeSpellTurningLevels(4)).toBe(10);
    expect(computeSpellTurningLevels(9)).toBe(10);
  });

  it("handles full turn, partial turn, exhausted turning, area rejection, and touch rejection", () => {
    const full = evaluateSpellTurning({ remainingLevels: 8, incomingSpellLevel: 5 });
    expect(full.outcome).toBe("fully-turned");
    expect(full.levelsRemaining).toBe(3);
    expect(full.levelsConsumed).toBe(5);
    expect(full.partialTurnChancePercent).toBe(100);
    expect(full.turnedBackAtCaster).toBe(true);
    expect(full.casterAffected).toBe(true);
    expect(full.targetAffected).toBe(false);

    const partial = evaluateSpellTurning({
      remainingLevels: 3,
      incomingSpellLevel: 6,
      d100Roll: 45,
    });
    expect(partial.outcome).toBe("partially-turned");
    expect(partial.partialTurnChancePercent).toBe(50);
    expect(partial.levelsRemaining).toBe(0);
    expect(partial.turnedBackAtCaster).toBe(true);
    // P1-04: partial turn roll stored in partialTurnRoll, never resonanceRoll.
    expect(partial.partialTurnRoll).toBe(45);
    expect(partial.resonanceRoll).toBeNull();

    const partialFail = evaluateSpellTurning({
      remainingLevels: 3,
      incomingSpellLevel: 6,
      d100Roll: 51,
    });
    expect(partialFail.turnedBackAtCaster).toBe(false);
    expect(partialFail.targetAffected).toBe(true);
    expect(partialFail.partialTurnRoll).toBe(51);
    expect(partialFail.resonanceRoll).toBeNull();

    const exhausted = evaluateSpellTurning({ remainingLevels: 0, incomingSpellLevel: 3 });
    expect(exhausted.outcome).toBe("not-turned");
    expect(exhausted.levelsRemaining).toBe(0);

    const area = evaluateSpellTurning({ remainingLevels: 8, incomingSpellLevel: 3, isAreaSpell: true });
    expect(area.outcome).toBe("not-turnable");
    expect(area.notTurnableReason).toBe("area-spell");
    expect(area.levelsRemaining).toBe(8);

    const touch = evaluateSpellTurning({ remainingLevels: 8, incomingSpellLevel: 4, isTouchSpell: true });
    expect(touch.outcome).toBe("not-turnable");
    expect(touch.notTurnableReason).toBe("touch-spell");
    expect(touch.levelsRemaining).toBe(8);
  });

  it("resolves all four bands of the CRB p. 346 Spell Turning resonance field table", () => {
    const drained = evaluateSpellTurning({
      remainingLevels: 7,
      incomingSpellLevel: 4,
      casterAlsoHasSpellTurning: true,
      d100Roll: 70,
    });
    expect(drained.outcome).toBe("resonance-field");
    expect(drained.resonanceEffect).toBe("spell-drained");
    expect(drained.targetAffected).toBe(false);
    expect(drained.casterAffected).toBe(false);

    const bothHit = evaluateSpellTurning({
      remainingLevels: 7,
      incomingSpellLevel: 4,
      casterAlsoHasSpellTurning: true,
      d100Roll: 71,
    });
    expect(bothHit.resonanceEffect).toBe("both-affected-full");
    expect(bothHit.targetAffected).toBe(true);
    expect(bothHit.casterAffected).toBe(true);

    const loseTurning = evaluateSpellTurning({
      remainingLevels: 7,
      incomingSpellLevel: 4,
      casterAlsoHasSpellTurning: true,
      d100Roll: 97,
    });
    expect(loseTurning.resonanceEffect).toBe("both-lose-turning");
    expect(loseTurning.bothLoseTurning).toBe(true);
    expect(loseTurning.levelsRemaining).toBe(0);

    const rift = evaluateSpellTurning({
      remainingLevels: 7,
      incomingSpellLevel: 4,
      casterAlsoHasSpellTurning: true,
      d100Roll: 98,
    });
    expect(rift.resonanceEffect).toBe("rift-plane-shift");
    expect(rift.riftTriggered).toBe(true);
    expect(rift.levelsRemaining).toBe(0);
  });
});

describe("Wave C4 Part 1: Persistent Terrain & Hazard AoEs", () => {
  it("evaluates black-tentacles CMB = CL + 5, 1d6+4 grapple damage, and Freedom of Movement immunity", () => {
    const caught = evaluateSpellHazardZone({
      kind: "black-tentacles",
      casterLevel: 7,
      targetCmd: 18,
      cmbD20Roll: 10,
      rng: createSequenceRng([5]),
    });
    expect(caught.cmb).toBe(12);
    expect(caught.difficultTerrain).toBe(true);
    expect(caught.appliesConditions).toEqual(["grappled"]);
    expect(caught.damageFormula).toBe("1d6+4");
    expect(caught.damageType).toBe("bludgeoning");
    expect(caught.damageTotal).toBe(9);

    const fom = evaluateSpellHazardZone({
      kind: "black-tentacles",
      casterLevel: 7,
      targetCmd: 10,
      cmbD20Roll: 20,
      targetFreedomOfMovement: true,
    });
    expect(fom.immune).toBe(true);
    expect(fom.difficultTerrain).toBe(false);
    expect(fom.appliesConditions).toEqual([]);
    expect(fom.damageTotal).toBe(0);

    // P1-05: omitted cmbD20Roll without rng does NOT treat d20 as 0 (returns unrolled).
    const unrolled = evaluateSpellHazardZone({
      kind: "black-tentacles",
      casterLevel: 7,
      targetCmd: 10,
    });
    expect(unrolled.appliesConditions).toEqual([]);
    expect(unrolled.damageTotal).toBeNull();

    // P1-05: omitted cmbD20Roll WITH rng rolls d20 first (Nat 1 auto-fail, Nat 20 auto-succeed).
    const nat1 = evaluateSpellHazardZone({
      kind: "black-tentacles",
      casterLevel: 20,
      targetCmd: 5,
      rng: createSequenceRng([1]),
    });
    expect(nat1.appliesConditions).toEqual([]);
    expect(nat1.damageTotal).toBeNull();

    const nat20 = evaluateSpellHazardZone({
      kind: "black-tentacles",
      casterLevel: 1,
      targetCmd: 50,
      rng: createSequenceRng([20, 4]),
    });
    expect(nat20.appliesConditions).toEqual(["grappled"]);
    expect(nat20.damageTotal).toBe(8);
  });

  it("evaluates grease prone/Acrobatics DC 10 and flying/FoM immunity", () => {
    const slipped = evaluateSpellHazardZone({
      kind: "grease",
      saveDc: 15,
      saveRollTotal: 14,
    });
    expect(slipped.acrobaticsDc).toBe(10);
    expect(slipped.difficultTerrain).toBe(false);
    expect(slipped.halfSpeedMovement).toBe(true);
    expect(slipped.saved).toBe(false);
    expect(slipped.appliesConditions).toEqual(["prone"]);

    const flying = evaluateSpellHazardZone({
      kind: "grease",
      saveDc: 15,
      saveRollTotal: 1,
      targetFlying: true,
    });
    expect(flying.immune).toBe(true);
    expect(flying.difficultTerrain).toBe(false);
    expect(flying.appliesConditions).toEqual([]);
  });

  it("evaluates web conditions, 2d4 fire clearing, and FoM interaction", () => {
    const trapped = evaluateSpellHazardZone({
      kind: "web",
      saveDc: 16,
      saveRollTotal: 12,
      fireApplied: true,
      rng: createSequenceRng([3, 4]),
    });
    expect(trapped.appliesConditions).toEqual(["grappled"]);
    expect(trapped.fireClearsSquare).toBe(true);
    expect(trapped.damageFormula).toBe("2d4");
    expect(trapped.damageTotal).toBe(7);

    // P1-05: web without fireApplied must report fireClearsSquare: false.
    const unlit = evaluateSpellHazardZone({
      kind: "web",
      saveDc: 16,
      saveRollTotal: 12,
    });
    expect(unlit.fireClearsSquare).toBe(false);
    expect(unlit.damageFormula).toBeNull();
    expect(unlit.damageTotal).toBeNull();

    // FoM ignores grapple/entangle/difficult terrain, but open fire in Web still burns for 2d4.
    const fomBurned = evaluateSpellHazardZone({
      kind: "web",
      saveDc: 16,
      saveRollTotal: 1,
      targetFreedomOfMovement: true,
      fireApplied: true,
      rng: createSequenceRng([2, 3]),
    });
    expect(fomBurned.immune).toBe(true);
    expect(fomBurned.appliesConditions).toEqual([]);
    expect(fomBurned.difficultTerrain).toBe(false);
    expect(fomBurned.fireClearsSquare).toBe(true);
    expect(fomBurned.damageTotal).toBe(5);
  });

  it("evaluates entangle with and without Freedom of Movement", () => {
    const hit = evaluateSpellHazardZone({
      kind: "entangle",
      saveDc: 14,
      saveRollTotal: 13,
    });
    expect(hit.difficultTerrain).toBe(true);
    expect(hit.appliesConditions).toEqual(["entangled"]);

    const immune = evaluateSpellHazardZone({
      kind: "entangle",
      saveDc: 14,
      saveRollTotal: 1,
      targetFreedomOfMovement: true,
    });
    expect(immune.immune).toBe(true);
    expect(immune.appliesConditions).toEqual([]);
  });

  it("evaluates cloudkill HD tiers, poison immunity, and Death Ward", () => {
    // <= 3 HD auto-slay (no save).
    const lowHd = evaluateSpellHazardZone({ kind: "cloudkill", targetHd: 3, saveDc: 18 });
    expect(lowHd.requiresSave).toBe(false);
    expect(lowHd.autoSlay).toBe(true);
    expect(lowHd.slain).toBe(true);

    // CRB p. 256: Cloudkill is [poison] (NOT [death]), so Death Ward does NOT block <= 3 HD auto-slay!
    const lowHdDw = evaluateSpellHazardZone({
      kind: "cloudkill",
      targetHd: 3,
      saveDc: 18,
      targetDeathWard: true,
    });
    expect(lowHdDw.autoSlay).toBe(true);
    expect(lowHdDw.slain).toBe(true);
    expect(lowHdDw.deathEffectBlockedByDeathWard).toBe(false);

    // 4-6 HD: save or slay; 1d4 Con on success.
    const midHdFail = evaluateSpellHazardZone({
      kind: "cloudkill",
      targetHd: 5,
      saveDc: 18,
      saveRollTotal: 17,
    });
    expect(midHdFail.requiresSave).toBe(true);
    expect(midHdFail.slain).toBe(true);

    const midHdPass = evaluateSpellHazardZone({
      kind: "cloudkill",
      targetHd: 5,
      saveDc: 18,
      saveRollTotal: 18,
      rng: createSequenceRng([3]),
    });
    expect(midHdPass.slain).toBe(false);
    expect(midHdPass.conDamageTotal).toBe(3);

    // > 6 HD: 1d4 Con (half on Fort).
    const highHdPass = evaluateSpellHazardZone({
      kind: "cloudkill",
      targetHd: 10,
      saveDc: 18,
      saveRollTotal: 20,
      rng: createSequenceRng([3]),
    });
    expect(highHdPass.slain).toBe(false);
    expect(highHdPass.conDamageTotal).toBe(1); // floor(3/2)

    // Poison immunity blocks Cloudkill completely.
    const poisonImmune = evaluateSpellHazardZone({
      kind: "cloudkill",
      targetHd: 2,
      targetPoisonImmune: true,
    });
    expect(poisonImmune.immune).toBe(true);
    expect(poisonImmune.autoSlay).toBe(false);
    expect(poisonImmune.slain).toBe(false);
    expect(poisonImmune.conDamageTotal).toBe(0);

    // P1-05: omitted or NaN targetHd fails closed (never defaults to 0 and auto-slays).
    for (const badHd of [undefined, Number.NaN, -1]) {
      const missingHd = evaluateSpellHazardZone({
        kind: "cloudkill",
        targetHd: badHd,
        saveDc: 18,
      });
      expect(missingHd.requiresSave).toBe(false);
      expect(missingHd.autoSlay).toBe(false);
      expect(missingHd.slain).toBeNull();
      expect(missingHd.conDamageTotal).toBeNull();
    }
  });

  it("evaluates wall-of-fire proximity tiers, CL cap at 20, and 2x undead multiplier", () => {
    const close = evaluateSpellHazardZone({
      kind: "wall-of-fire",
      casterLevel: 10,
      wallOfFirePosition: "within-10ft",
      rng: createSequenceRng([3, 4]),
    });
    expect(close.damageFormula).toBe("2d4");
    expect(close.damageTotal).toBe(7);

    const far = evaluateSpellHazardZone({
      kind: "wall-of-fire",
      casterLevel: 10,
      wallOfFirePosition: "within-20ft",
      rng: createSequenceRng([3]),
    });
    expect(far.damageFormula).toBe("1d4");
    expect(far.damageTotal).toBe(3);

    // CL 25 caps at +20; undead takes 2x damage.
    const throughUndead = evaluateSpellHazardZone({
      kind: "wall-of-fire",
      casterLevel: 25,
      wallOfFirePosition: "passing-through",
      targetIsUndead: true,
      rng: createSequenceRng([4, 6]),
    });
    expect(throughUndead.damageFormula).toBe("2d6+20");
    expect(throughUndead.undeadMultiplier).toBe(2);
    expect(throughUndead.damageTotal).toBe(60); // (4 + 6 + 20) * 2
  });

  it("evaluates wall-of-force HP, Hardness 30 damage subtraction, and exact counter list (CRB p. 367)", () => {
    const intact = evaluateSpellHazardZone({
      kind: "wall-of-force",
      casterLevel: 9,
      incomingDamage: 50,
      wallOfForceCounter: "meteor-swarm",
    });
    expect(intact.hardness).toBe(30);
    expect(intact.wallHp).toBe(180);
    expect(intact.damageTotal).toBe(20); // 50 - 30 Hardness
    expect(intact.wallHpRemaining).toBe(160);
    expect(intact.wallDestroyed).toBe(false);
    expect(intact.blocksLineOfEffect).toBe(true);
    expect(intact.blocksSpells).toBe(true);
    expect(intact.immuneToPhysicalAndEnergy).toBe(false);
    expect(intact.validCounters).toEqual(WALL_OF_FORCE_COUNTERS);

    for (const counter of WALL_OF_FORCE_COUNTERS) {
      const broken = evaluateSpellHazardZone({
        kind: "wall-of-force",
        casterLevel: 9,
        wallOfForceCounter: counter,
      });
      expect(broken.wallDestroyed).toBe(true);
      expect(broken.wallHpRemaining).toBe(0);
      expect(broken.blocksLineOfEffect).toBe(false);
    }
  });

  it("evaluates wall-of-thorns AC reduction clamped at 0 and FoM/Woodland Stride immunity", () => {
    const hit = evaluateSpellHazardZone({ kind: "wall-of-thorns", targetAc: 18 });
    expect(hit.damageTotal).toBe(7);

    const highAc = evaluateSpellHazardZone({ kind: "wall-of-thorns", targetAc: 30 });
    expect(highAc.damageTotal).toBe(0);

    const woodland = evaluateSpellHazardZone({
      kind: "wall-of-thorns",
      targetAc: 10,
      targetWoodlandStride: true,
    });
    expect(woodland.immune).toBe(true);
    expect(woodland.damageTotal).toBe(0);

    const fom = evaluateSpellHazardZone({
      kind: "wall-of-thorns",
      targetAc: 10,
      targetFreedomOfMovement: true,
    });
    expect(fom.immune).toBe(true);
    expect(fom.damageTotal).toBe(0);

    // P1-05: NaN / Infinity inputs fail closed instead of propagating NaN.
    expect(computeMirrorImageCount(Number.NaN, Number.NaN)).toBe(1);
    expect(computeSpellTurningLevels(Number.NaN)).toBe(7);
    expect(evaluateMirrorImageHit({ currentImages: Number.NaN, attackHitsTargetAc: true }).imagesBefore).toBe(0);
    expect(evaluateSpellHazardZone({ kind: "wall-of-thorns", targetAc: Number.NaN }).damageTotal).toBeNull();
  });
});
