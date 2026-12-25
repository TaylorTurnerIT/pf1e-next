import { describe, expect, it } from "vitest";
import {
  SIZE_RANK_ORDER,
  SWARM_IMMUNE_COMBAT_MANEUVERS,
  UMR_ORIGINAL_BOOK_VERIFIED,
  evaluateFastHealingTick,
  evaluateMonsterSpecialAttack,
  evaluateRegenerationTick,
  evaluateSpecialSensesDetection,
  evaluateSwarmAttack,
  evaluateSwarmDefenses,
  getSizeRank,
  isSwarmImmuneToSingleTargetSpell,
  normalizeSizeKey,
  normalizeSpecialAttackKind,
  normalizeSwarmConstituentSize,
  type MonsterSpecialAttackInput,
} from "../../module/combat-next/universal-monster-rules";

describe("Wave C5 Part 1 — Universal Monster Rules & Special Senses Engine", () => {
  it("preserves original_book_verified: false provenance", () => {
    expect(UMR_ORIGINAL_BOOK_VERIFIED).toBe(false);
    expect(normalizeSizeKey("Medium")).toBe("med");
    expect(normalizeSizeKey("gargantuan")).toBe("grg");
    expect(normalizeSizeKey("kaiju")).toBeNull();
    expect(getSizeRank("large")).toBe(SIZE_RANK_ORDER.lg);
    expect(getSizeRank("bogus")).toBeNull();
  });

  describe("1. Regeneration & Fast Healing (Bestiary pp. 300, 303)", () => {
    it("heals active regeneration up to maxHp and prevents death even at <= -Con", () => {
      const result = evaluateRegenerationTick({
        currentHp: -20,
        maxHp: 60,
        conScore: 14,
        regenerationAmount: 5,
        suppressedBy: ["fire", "acid"],
      });

      expect(result.suppressed).toBe(false);
      expect(result.suppressedRoundsAfter).toBe(0);
      expect(result.triggeredBy).toEqual([]);
      expect(result.amountHealed).toBe(5);
      expect(result.hpAfter).toBe(-15);
      expect(result.canDieFromHpDamage).toBe(false);
      expect(result.isDead).toBe(false);
      expect(result.isUnconscious).toBe(true);
      expect(result.original_book_verified).toBe(false);
    });

    it("caps regeneration healing at maxHp", () => {
      const result = evaluateRegenerationTick({
        currentHp: 58,
        maxHp: 60,
        conScore: 14,
        regenerationAmount: 5,
        suppressedBy: ["fire"],
      });

      expect(result.amountHealed).toBe(2);
      expect(result.hpAfter).toBe(60);
      expect(result.isUnconscious).toBe(false);
    });

    it("suppresses regeneration for 1 round when > 0 matching normalized damage hits", () => {
      const result = evaluateRegenerationTick({
        currentHp: -18,
        maxHp: 80,
        conScore: 16,
        regenerationAmount: 10,
        suppressedBy: ["cold iron", "good"],
        incomingDamageParts: [
          { damageType: "slashing", amount: 12, traits: ["cold-iron"] },
        ],
      });

      expect(result.suppressed).toBe(true);
      expect(result.suppressedRoundsAfter).toBe(1);
      expect(result.triggeredBy).toEqual(["coldIron"]);
      expect(result.amountHealed).toBe(0);
      expect(result.hpAfter).toBe(-18);
      expect(result.canDieFromHpDamage).toBe(true);
      expect(result.isDead).toBe(true);
    });

    it("normalizes silver/alchemicalSilver and electric/electricity aliases", () => {
      const result = evaluateRegenerationTick({
        currentHp: 10,
        maxHp: 50,
        conScore: 12,
        regenerationAmount: 5,
        suppressedBy: ["alchemical silver", "electricity"],
        incomingDamageParts: [
          { damageType: "electric", amount: 4 },
          { damageType: "piercing", amount: 6, traits: ["silver"] },
        ],
      });

      expect(result.suppressed).toBe(true);
      expect(result.triggeredBy).toEqual(["electricity", "alchemicalSilver"]);
      expect(result.amountHealed).toBe(0);
      expect(result.isDead).toBe(false);
    });

    it("does NOT suppress regeneration on 0-damage immune hit or non-matching type", () => {
      const result = evaluateRegenerationTick({
        currentHp: -16,
        maxHp: 60,
        conScore: 14,
        regenerationAmount: 5,
        suppressedBy: ["fire", "acid"],
        incomingDamageParts: [
          { damageType: "fire", amount: 0 },
          { damageType: "cold", amount: 25 },
          { damageType: "acid", amount: Number.NaN },
        ],
      });

      expect(result.suppressed).toBe(false);
      expect(result.suppressedRoundsAfter).toBe(0);
      expect(result.triggeredBy).toEqual([]);
      expect(result.amountHealed).toBe(5);
      expect(result.hpAfter).toBe(-11);
      expect(result.canDieFromHpDamage).toBe(false);
      expect(result.isDead).toBe(false);
    });

    it("keeps prior suppression active until remaining rounds expire", () => {
      const result = evaluateRegenerationTick({
        currentHp: 10,
        maxHp: 40,
        conScore: 12,
        regenerationAmount: 5,
        suppressedBy: ["fire"],
        suppressedRoundsRemaining: 1,
      });

      expect(result.suppressed).toBe(true);
      expect(result.suppressedRoundsAfter).toBe(0);
      expect(result.amountHealed).toBe(0);
      expect(result.canDieFromHpDamage).toBe(true);
    });

    it("does NOT grant death immunity when regenerationAmount is 0 or negative", () => {
      for (const amount of [0, -5]) {
        const result = evaluateRegenerationTick({
          currentHp: -14,
          maxHp: 60,
          conScore: 14,
          regenerationAmount: amount,
          suppressedBy: ["fire"],
        });

        expect(result.suppressed).toBe(false);
        expect(result.amountHealed).toBe(0);
        expect(result.hpAfter).toBe(-14);
        expect(result.canDieFromHpDamage).toBe(true);
        expect(result.isDead).toBe(true);
        expect(result.isUnconscious).toBe(true);
      }
    });

    it("fast healing heals alive creatures up to maxHp", () => {
      const result = evaluateFastHealingTick({
        currentHp: 17,
        maxHp: 20,
        conScore: 12,
        fastHealingAmount: 5,
      });

      expect(result.amountHealed).toBe(3);
      expect(result.hpAfter).toBe(20);
      expect(result.isDead).toBe(false);
      expect(result.stoppedBecauseDead).toBe(false);
      expect(result.original_book_verified).toBe(false);
    });

    it("fast healing stops completely and never resurrects dead creatures", () => {
      const byHp = evaluateFastHealingTick({
        currentHp: -14,
        maxHp: 40,
        conScore: 14,
        fastHealingAmount: 10,
      });
      expect(byHp.amountHealed).toBe(0);
      expect(byHp.hpAfter).toBe(-14);
      expect(byHp.isDead).toBe(true);
      expect(byHp.stoppedBecauseDead).toBe(true);

      const byFlag = evaluateFastHealingTick({
        currentHp: 5,
        maxHp: 40,
        conScore: 14,
        fastHealingAmount: 10,
        isDead: true,
      });
      expect(byFlag.amountHealed).toBe(0);
      expect(byFlag.hpAfter).toBe(5);
      expect(byFlag.isDead).toBe(true);
      expect(byFlag.stoppedBecauseDead).toBe(true);
    });
  });

  describe("2. Swarm Traits (Bestiary p. 315)", () => {
    it("grants weapon immunity (0x) to Fine and Diminutive swarms", () => {
      for (const size of ["fine", "diminutive", "DIM"]) {
        const defenses = evaluateSwarmDefenses({ constituentSize: size });
        expect(defenses).not.toBeNull();
        expect(defenses?.weaponDamageMultiplier).toBe(0);
        expect(defenses?.immuneToWeaponDamage).toBe(true);
        expect(defenses?.aoeDamageMultiplier).toBe(1.5);
        expect(defenses?.immuneToSingleTargetSpells).toBe(true);
        expect(defenses?.mindAffectingSingleTargetApplies).toBe(false);
        expect(defenses?.immuneToCriticalAndFlanking).toBe(true);
        expect(defenses?.immuneToCombatManeuvers).toEqual(SWARM_IMMUNE_COMBAT_MANEUVERS);
        expect(defenses?.immuneToCombatManeuvers).toEqual([
          "trip",
          "bull-rush",
          "grapple",
          "disarm",
          "sunder",
          "overrun",
          "reposition",
          "drag",
        ]);
        expect(isSwarmImmuneToSingleTargetSpell(defenses!, { isMindAffecting: true })).toBe(true);
      }
    });

    it("halves weapon damage (0.5x) for Tiny swarms and preserves hive-mind exception", () => {
      const defenses = evaluateSwarmDefenses({
        constituentSize: "tiny",
        isHiveMindOrIntelligent: true,
      });

      expect(defenses).not.toBeNull();
      expect(defenses?.weaponDamageMultiplier).toBe(0.5);
      expect(defenses?.immuneToWeaponDamage).toBe(false);
      expect(defenses?.aoeDamageMultiplier).toBe(1.5);
      expect(defenses?.mindAffectingSingleTargetApplies).toBe(true);
      expect(isSwarmImmuneToSingleTargetSpell(defenses!, { isMindAffecting: false })).toBe(true);
      expect(isSwarmImmuneToSingleTargetSpell(defenses!, { isMindAffecting: true })).toBe(false);
    });

    it("fails closed (null) on unknown swarm constituent size", () => {
      expect(normalizeSwarmConstituentSize("small")).toBeNull();
      expect(evaluateSwarmDefenses({ constituentSize: "small" })).toBeNull();
      expect(evaluateSwarmDefenses({ constituentSize: "medium" })).toBeNull();
      expect(evaluateSwarmDefenses({ constituentSize: "unknown" })).toBeNull();
    });

    it("computes Swarm auto-hit attack and Distraction Fortitude DC accurately", () => {
      const failed = evaluateSwarmAttack({
        hitDice: 5,
        conMod: 2,
        swarmDamageFormula: "2d6",
        targetDistractionSaveRoll: 13,
      });
      // DC = 10 + floor(5/2) + 2 = 14
      expect(failed.autoHitsOccupiedSquares).toBe(true);
      expect(failed.swarmDamageFormula).toBe("2d6");
      expect(failed.distractionDc).toBe(14);
      expect(failed.distractionSaved).toBe(false);
      expect(failed.conditionApplied).toBe("nauseated");
      expect(failed.conditionDurationRounds).toBe(1);

      const saved = evaluateSwarmAttack({
        hitDice: 5,
        conMod: 2,
        swarmDamageFormula: "2d6",
        targetDistractionSaveRoll: 14,
      });
      expect(saved.distractionSaved).toBe(true);
      expect(saved.conditionApplied).toBeNull();
      expect(saved.conditionDurationRounds).toBe(0);

      const immune = evaluateSwarmAttack({
        hitDice: 0,
        conMod: 1,
        swarmDamageFormula: "1d6",
        targetDistractionSaveRoll: 2,
        targetImmuneToNausea: true,
      });
      // max(1, 0) => floor(1/2) = 0 => DC 11
      expect(immune.distractionDc).toBe(11);
      expect(immune.distractionSaved).toBe(false);
      expect(immune.conditionApplied).toBeNull();
    });
  });

  describe("3. Special Senses & Concealment/Flanking Bypass (Bestiary pp. 298–304)", () => {
    it("Blindsight pinpoints and negates concealment even against invisible/magical darkness", () => {
      const result = evaluateSpecialSensesDetection({
        senses: { blindsightFt: 30 },
        distanceFt: 30,
        target: { isInvisible: true, inMagicalDarkness: true },
      });

      expect(result.detected).toBe(true);
      expect(result.pinpointed).toBe(true);
      expect(result.effectiveConcealmentPercent).toBe(0);
      expect(result.visualConcealmentNegated).toBe(true);
      expect(result.sensesTriggered).toContain("blindsight");
      expect(result.pinpointedBy).toContain("blindsight");
    });

    it("Blindsense pinpoints square but retains 50% total concealment", () => {
      const inRange = evaluateSpecialSensesDetection({
        senses: { blindsenseFt: 30 },
        distanceFt: 25,
        target: { isInvisible: true },
      });
      expect(inRange.detected).toBe(true);
      expect(inRange.pinpointed).toBe(true);
      expect(inRange.effectiveConcealmentPercent).toBe(50);
      expect(inRange.visualConcealmentNegated).toBe(false);
      expect(inRange.sensesTriggered).toContain("blindsense");

      const outOfRange = evaluateSpecialSensesDetection({
        senses: { blindsenseFt: 30 },
        distanceFt: 35,
        target: { isInvisible: true },
      });
      expect(outOfRange.detected).toBe(false);
      expect(outOfRange.pinpointed).toBe(false);
      expect(outOfRange.effectiveConcealmentPercent).toBe(50);
    });

    it("Tremorsense pinpoints ground targets only and never detects flying targets", () => {
      const grounded = evaluateSpecialSensesDetection({
        senses: { tremorsenseFt: 60 },
        distanceFt: 45,
        target: { inMundaneDarkness: true, isTouchingGround: true },
      });
      expect(grounded.detected).toBe(true);
      expect(grounded.pinpointed).toBe(true);
      expect(grounded.effectiveConcealmentPercent).toBe(50);
      expect(grounded.sensesTriggered).toContain("tremorsense");

      const flying = evaluateSpecialSensesDetection({
        senses: { tremorsenseFt: 60 },
        distanceFt: 10,
        target: { inMundaneDarkness: true, isTouchingGround: false },
      });
      expect(flying.detected).toBe(false);
      expect(flying.pinpointed).toBe(false);
      expect(flying.effectiveConcealmentPercent).toBe(50);
      expect(flying.sensesTriggered).toEqual([]);
    });

    it("Lifesense detects living non-dead creatures ONLY and negates concealment, ignoring undead/dead/constructs", () => {
      const living = evaluateSpecialSensesDetection({
        senses: { lifesenseFt: 60 },
        distanceFt: 40,
        target: { isInvisible: true, inMagicalDarkness: true, isLiving: true },
      });
      expect(living.detected).toBe(true);
      expect(living.pinpointed).toBe(true);
      expect(living.effectiveConcealmentPercent).toBe(0);
      expect(living.visualConcealmentNegated).toBe(true);
      expect(living.sensesTriggered).toContain("lifesense");

      const undead = evaluateSpecialSensesDetection({
        senses: { lifesenseFt: 60 },
        distanceFt: 40,
        target: { isInvisible: true, inMagicalDarkness: true, isUndead: true, isLivingOrUndead: true },
      });
      expect(undead.detected).toBe(false);
      expect(undead.pinpointed).toBe(false);
      expect(undead.effectiveConcealmentPercent).toBe(50);

      const construct = evaluateSpecialSensesDetection({
        senses: { lifesenseFt: 60 },
        distanceFt: 20,
        target: { inMundaneDarkness: true, isLiving: false },
      });
      expect(construct.detected).toBe(false);
      expect(construct.pinpointed).toBe(false);
      expect(construct.effectiveConcealmentPercent).toBe(50);
      expect(construct.sensesTriggered).toEqual([]);
    });

    it("Scent scales with wind direction and pinpoints only at <= 5 ft", () => {
      const downwindFar = evaluateSpecialSensesDetection({
        senses: { scentFt: 30 },
        distanceFt: 55,
        target: { isInvisible: true, windDirection: "downwind" },
      });
      expect(downwindFar.effectiveScentRangeFt).toBe(60);
      expect(downwindFar.detected).toBe(true);
      expect(downwindFar.pinpointed).toBe(false);
      expect(downwindFar.effectiveConcealmentPercent).toBe(50);

      const upwindMiss = evaluateSpecialSensesDetection({
        senses: { scentFt: 30 },
        distanceFt: 20,
        target: { isInvisible: true, windDirection: "upwind" },
      });
      expect(upwindMiss.effectiveScentRangeFt).toBe(15);
      expect(upwindMiss.detected).toBe(false);
      expect(upwindMiss.pinpointed).toBe(false);

      const adjacent = evaluateSpecialSensesDetection({
        senses: { hasScent: true },
        distanceFt: 5,
        target: { isInvisible: true, windDirection: "none" },
      });
      expect(adjacent.effectiveScentRangeFt).toBe(30);
      expect(adjacent.detected).toBe(true);
      expect(adjacent.pinpointed).toBe(true);
      expect(adjacent.pinpointedBy).toContain("scent");
      expect(adjacent.effectiveConcealmentPercent).toBe(50);
    });

    it("Darkvision, See in Darkness, Low-Light Vision, and All-Around Vision obey RAW", () => {
      const dvMundane = evaluateSpecialSensesDetection({
        senses: { darkvisionFt: 60 },
        distanceFt: 60,
        target: { inMundaneDarkness: true },
      });
      expect(dvMundane.detected).toBe(true);
      expect(dvMundane.effectiveConcealmentPercent).toBe(0);
      expect(dvMundane.sensesTriggered).toContain("darkvision");

      const dvMagical = evaluateSpecialSensesDetection({
        senses: { darkvisionFt: 60 },
        distanceFt: 30,
        target: { inMagicalDarkness: true },
      });
      expect(dvMagical.detected).toBe(false);
      expect(dvMagical.effectiveConcealmentPercent).toBe(50);

      const seeInDark = evaluateSpecialSensesDetection({
        senses: { darkvisionFt: 60, seeInDarkness: true },
        distanceFt: 90,
        target: { inMagicalDarkness: true },
      });
      expect(seeInDark.detected).toBe(true);
      expect(seeInDark.pinpointed).toBe(true);
      expect(seeInDark.effectiveConcealmentPercent).toBe(0);
      expect(seeInDark.sensesTriggered).toContain("see-in-darkness");

      const llvDim = evaluateSpecialSensesDetection({
        senses: { lowLightVision: true },
        distanceFt: 50,
        target: { inDimLight: true },
      });
      expect(llvDim.detected).toBe(true);
      expect(llvDim.effectiveConcealmentPercent).toBe(0);
      expect(llvDim.sensesTriggered).toContain("low-light-vision");

      const llvDark = evaluateSpecialSensesDetection({
        senses: { lowLightVision: true },
        distanceFt: 20,
        target: { inMundaneDarkness: true },
      });
      expect(llvDark.detected).toBe(false);
      expect(llvDark.effectiveConcealmentPercent).toBe(50);

      const normalDim = evaluateSpecialSensesDetection({
        senses: { allAroundVision: true },
        distanceFt: 20,
        target: { inDimLight: true },
      });
      expect(normalDim.detected).toBe(true);
      expect(normalDim.pinpointed).toBe(true);
      expect(normalDim.sensesTriggered).toContain("normal-vision");
      expect(normalDim.pinpointedBy).toContain("normal-vision");
      expect(normalDim.effectiveConcealmentPercent).toBe(20);
      expect(normalDim.cannotBeFlanked).toBe(true);

      const negativeDist = evaluateSpecialSensesDetection({
        senses: { blindsightFt: 60 },
        distanceFt: -5,
        target: { isInvisible: true },
      });
      expect(negativeDist.detected).toBe(false);
      expect(negativeDist.pinpointed).toBe(false);
      expect(negativeDist.effectiveConcealmentPercent).toBe(50);
    });
  });

  describe("4. Core Bestiary Combat UMRs (Bestiary pp. 298–306)", () => {
    it("fails closed (null) on unknown kind or non-finite inputs", () => {
      expect(normalizeSpecialAttackKind("unknown-umr")).toBeNull();
      expect(normalizeSpecialAttackKind("swallow_whole")).toBe("swallow-whole");
      expect(normalizeSpecialAttackKind("FrightfulPresence")).toBe("frightful-presence");
      expect(
        evaluateMonsterSpecialAttack({ kind: "bogus" } as unknown as MonsterSpecialAttackInput),
      ).toBeNull();
      expect(
        evaluateMonsterSpecialAttack({
          kind: "grab",
          attackerSizeRank: Number.NaN,
          targetSizeRank: 4,
        }),
      ).toBeNull();
    });

    it("Grab enforces size limit unless grabAnySize is true and grants +4 Grapple CMB", () => {
      const sameSize = evaluateMonsterSpecialAttack({
        kind: "grab",
        attackerSizeRank: SIZE_RANK_ORDER.lg,
        targetSizeRank: SIZE_RANK_ORDER.lg,
        baseGrappleCmb: 14,
      });
      expect(sameSize?.kind).toBe("grab");
      if (sameSize?.kind === "grab") {
        expect(sameSize.eligible).toBe(true);
        expect(sameSize.grappleCmbBonus).toBe(4);
        expect(sameSize.effectiveGrappleCmb).toBe(18);
      }

      const tooBig = evaluateMonsterSpecialAttack({
        kind: "grab",
        attackerSizeRank: SIZE_RANK_ORDER.med,
        targetSizeRank: SIZE_RANK_ORDER.lg,
        baseGrappleCmb: 10,
      });
      if (tooBig?.kind === "grab") {
        expect(tooBig.eligible).toBe(false);
        expect(tooBig.grappleCmbBonus).toBe(0);
        expect(tooBig.effectiveGrappleCmb).toBe(10);
      }

      const anySize = evaluateMonsterSpecialAttack({
        kind: "grab",
        attackerSizeRank: SIZE_RANK_ORDER.sm,
        targetSizeRank: SIZE_RANK_ORDER.huge,
        grabAnySize: true,
        baseGrappleCmb: 12,
      });
      if (anySize?.kind === "grab") {
        expect(anySize.eligible).toBe(true);
        expect(anySize.grappleCmbBonus).toBe(4);
        expect(anySize.effectiveGrappleCmb).toBe(16);
      }
    });

    it("Constrict, Pounce, Rake, and Rend enforce exact triggers and once-per-round Rend cap", () => {
      const constrictHit = evaluateMonsterSpecialAttack({
        kind: "constrict",
        grappleSucceeded: true,
        damageFormula: "2d6+9",
      });
      if (constrictHit?.kind === "constrict") {
        expect(constrictHit.triggered).toBe(true);
        expect(constrictHit.damageFormula).toBe("2d6+9");
      }

      const constrictMiss = evaluateMonsterSpecialAttack({
        kind: "constrict",
        grappleSucceeded: false,
        damageFormula: "2d6+9",
      });
      if (constrictMiss?.kind === "constrict") {
        expect(constrictMiss.triggered).toBe(false);
        expect(constrictMiss.damageFormula).toBeNull();
      }

      const pounce = evaluateMonsterSpecialAttack({ kind: "pounce", isCharging: true });
      if (pounce?.kind === "pounce") {
        expect(pounce.fullAttackOnCharge).toBe(true);
        expect(pounce.triggered).toBe(true);
      }

      const rakeNo = evaluateMonsterSpecialAttack({
        kind: "rake",
        startedTurnGrappling: false,
        executingPounce: false,
      });
      if (rakeNo?.kind === "rake") {
        expect(rakeNo.triggered).toBe(false);
        expect(rakeNo.extraClawAttacks).toBe(0);
      }

      const rakePounce = evaluateMonsterSpecialAttack({ kind: "rake", executingPounce: true });
      if (rakePounce?.kind === "rake") {
        expect(rakePounce.triggered).toBe(true);
        expect(rakePounce.extraClawAttacks).toBe(2);
      }

      const rendOneHit = evaluateMonsterSpecialAttack({
        kind: "rend",
        qualifyingHitsThisTurn: 1,
        damageFormula: "1d6+7",
      });
      if (rendOneHit?.kind === "rend") {
        expect(rendOneHit.triggered).toBe(false);
      }

      const rendTwoHits = evaluateMonsterSpecialAttack({
        kind: "rend",
        qualifyingHitsThisTurn: 2,
        damageFormula: "1d6+7",
      });
      if (rendTwoHits?.kind === "rend") {
        expect(rendTwoHits.triggered).toBe(true);
        expect(rendTwoHits.alreadyTriggeredAfter).toBe(true);
      }

      const rendTwice = evaluateMonsterSpecialAttack({
        kind: "rend",
        qualifyingHitsThisTurn: 4,
        alreadyTriggeredThisRound: true,
        damageFormula: "1d6+7",
      });
      if (rendTwice?.kind === "rend") {
        expect(rendTwice.triggered).toBe(false);
        expect(rendTwice.damageFormula).toBeNull();
      }
    });

    it("Trample enforces strictly smaller size, Ref DC, half damage, and AoO -4 save forfeit", () => {
      const equalSize = evaluateMonsterSpecialAttack({
        kind: "trample",
        hitDice: 10,
        strMod: 6,
        attackerSizeRank: SIZE_RANK_ORDER.lg,
        targetSizeRank: SIZE_RANK_ORDER.lg,
        defenderTakesAoo: true,
        targetReflexSaveRoll: 5,
      });
      if (equalSize?.kind === "trample") {
        expect(equalSize.eligible).toBe(false);
        expect(equalSize.forfeitsSave).toBe(false);
        expect(equalSize.aooAttackPenalty).toBe(0);
        expect(equalSize.damageMultiplier).toBe(0);
      }

      // DC = 10 + 5 + 6 = 21
      const saved = evaluateMonsterSpecialAttack({
        kind: "trample",
        hitDice: 10,
        strMod: 6,
        attackerSizeRank: SIZE_RANK_ORDER.lg,
        targetSizeRank: SIZE_RANK_ORDER.med,
        targetReflexSaveRoll: 21,
      });
      if (saved?.kind === "trample") {
        expect(saved.eligible).toBe(true);
        expect(saved.reflexDc).toBe(21);
        expect(saved.damageMultiplier).toBe(0.5);
      }

      const aoo = evaluateMonsterSpecialAttack({
        kind: "trample",
        hitDice: 10,
        strMod: 6,
        attackerSizeRank: SIZE_RANK_ORDER.lg,
        targetSizeRank: SIZE_RANK_ORDER.med,
        defenderTakesAoo: true,
        targetReflexSaveRoll: 30,
      });
      if (aoo?.kind === "trample") {
        expect(aoo.aooAttackPenalty).toBe(-4);
        expect(aoo.forfeitsSave).toBe(true);
        expect(aoo.damageMultiplier).toBe(1);
      }
    });

    it("Swallow Whole computes stomach AC, 1/10 HP cut-out threshold, and eligibility", () => {
      const result = evaluateMonsterSpecialAttack({
        kind: "swallow-whole",
        targetIsGrappledOrPinned: true,
        attackerSizeRank: SIZE_RANK_ORDER.huge,
        targetSizeRank: SIZE_RANK_ORDER.med,
        naturalArmor: 15,
        monsterMaxHp: 175,
        weaponIsLightSlashingOrPiercing: true,
        damageDealtToStomach: 17,
      });
      if (result?.kind === "swallow-whole") {
        expect(result.eligible).toBe(true);
        expect(result.stomachAc).toBe(17); // 10 + floor(15/2)
        expect(result.cutOutDamageThreshold).toBe(17); // floor(175/10)
        expect(result.canCutOut).toBe(true);
      }

      const wrongWeapon = evaluateMonsterSpecialAttack({
        kind: "swallow-whole",
        targetIsGrappledOrPinned: false,
        attackerSizeRank: SIZE_RANK_ORDER.huge,
        targetSizeRank: SIZE_RANK_ORDER.huge,
        naturalArmor: 10,
        monsterMaxHp: 5,
        weaponIsLightSlashingOrPiercing: false,
        damageDealtToStomach: 50,
      });
      if (wrongWeapon?.kind === "swallow-whole") {
        expect(wrongWeapon.eligible).toBe(false);
        expect(wrongWeapon.cutOutDamageThreshold).toBe(1);
        expect(wrongWeapon.canCutOut).toBe(false);
      }
    });

    it("Breath Weapon computes Ref DC and recharge countdown", () => {
      const ready = evaluateMonsterSpecialAttack({
        kind: "breath-weapon",
        hitDice: 12,
        conMod: 5,
        rechargeRoundsRemaining: 0,
        rechargeDurationRounds: 3,
        targetReflexSaveRoll: 21,
      });
      // DC = 10 + 6 + 5 = 21
      if (ready?.kind === "breath-weapon") {
        expect(ready.ready).toBe(true);
        expect(ready.reflexDc).toBe(21);
        expect(ready.rechargeRoundsAfterUse).toBe(3);
        expect(ready.damageMultiplier).toBe(0.5);
      }

      const recharging = evaluateMonsterSpecialAttack({
        kind: "breath-weapon",
        hitDice: 12,
        conMod: 5,
        rechargeRoundsRemaining: 2,
        targetReflexSaveRoll: 5,
      });
      if (recharging?.kind === "breath-weapon") {
        expect(recharging.ready).toBe(false);
        expect(recharging.rechargeRoundsAfterTick).toBe(1);
        expect(recharging.damageMultiplier).toBe(0);
      }
    });

    it("Frightful Presence enforces HD cap, 24-hour immunity, and panicked/shaken split", () => {
      // DC = 10 + floor(14/2) + 4 = 21
      const panicked = evaluateMonsterSpecialAttack({
        kind: "frightful-presence",
        monsterHd: 14,
        targetHd: 4,
        chaMod: 4,
        targetWillSaveRoll: 20,
      });
      if (panicked?.kind === "frightful-presence") {
        expect(panicked.eligible).toBe(true);
        expect(panicked.willDc).toBe(21);
        expect(panicked.saved).toBe(false);
        expect(panicked.conditionApplied).toBe("panicked");
      }

      const shaken = evaluateMonsterSpecialAttack({
        kind: "frightful-presence",
        monsterHd: 14,
        targetHd: 10,
        chaMod: 4,
        targetWillSaveRoll: 15,
      });
      if (shaken?.kind === "frightful-presence") {
        expect(shaken.conditionApplied).toBe("shaken");
      }

      const tooHighHd = evaluateMonsterSpecialAttack({
        kind: "frightful-presence",
        monsterHd: 14,
        targetHd: 15,
        chaMod: 4,
        targetWillSaveRoll: 1,
      });
      if (tooHighHd?.kind === "frightful-presence") {
        expect(tooHighHd.hdEligible).toBe(false);
        expect(tooHighHd.eligible).toBe(false);
        expect(tooHighHd.conditionApplied).toBeNull();
      }

      const saved = evaluateMonsterSpecialAttack({
        kind: "frightful-presence",
        monsterHd: 14,
        targetHd: 10,
        chaMod: 4,
        targetWillSaveRoll: 21,
      });
      if (saved?.kind === "frightful-presence") {
        expect(saved.saved).toBe(true);
        expect(saved.grants24HourImmunity).toBe(true);
        expect(saved.conditionApplied).toBeNull();
      }

      const alreadyImmune = evaluateMonsterSpecialAttack({
        kind: "frightful-presence",
        monsterHd: 14,
        targetHd: 4,
        chaMod: 4,
        targetImmuneFor24Hours: true,
        targetWillSaveRoll: 1,
      });
      if (alreadyImmune?.kind === "frightful-presence") {
        expect(alreadyImmune.eligible).toBe(false);
        expect(alreadyImmune.conditionApplied).toBeNull();
      }
    });

    it("Gaze handles normal, averting eyes (50%/20%), and closing eyes (immune/50%)", () => {
      const avertSafe = evaluateMonsterSpecialAttack({
        kind: "gaze",
        avertingEyes: true,
        avertRollPercent: 50,
      });
      if (avertSafe?.kind === "gaze") {
        expect(avertSafe.stance).toBe("averting-eyes");
        expect(avertSafe.avoidSaveChancePercent).toBe(50);
        expect(avertSafe.targetConcealmentPercent).toBe(20);
        expect(avertSafe.immuneToGaze).toBe(false);
        expect(avertSafe.mustAttemptSave).toBe(false);
      }

      const avertHit = evaluateMonsterSpecialAttack({
        kind: "gaze",
        avertingEyes: true,
        avertRollPercent: 51,
      });
      if (avertHit?.kind === "gaze") {
        expect(avertHit.mustAttemptSave).toBe(true);
      }

      const closed = evaluateMonsterSpecialAttack({
        kind: "gaze",
        avertingEyes: true,
        closingEyes: true,
      });
      if (closed?.kind === "gaze") {
        expect(closed.stance).toBe("closing-eyes");
        expect(closed.avoidSaveChancePercent).toBe(100);
        expect(closed.immuneToGaze).toBe(true);
        expect(closed.targetConcealmentPercent).toBe(50);
        expect(closed.mustAttemptSave).toBe(false);
      }
    });

    it("Energy Drain applies -1/-5 penalties, instant death at negLevels >= targetHd, and 24h Fort DC", () => {
      // DC = 10 + floor(10/2) + 3 = 18
      const nonLethal = evaluateMonsterSpecialAttack({
        kind: "energy-drain",
        monsterHd: 10,
        chaMod: 3,
        targetHd: 5,
        existingNegativeLevels: 1,
        incomingNegativeLevels: 2,
        fortSaveRoll24h: 18,
      });
      if (nonLethal?.kind === "energy-drain") {
        expect(nonLethal.totalNegativeLevels).toBe(3);
        expect(nonLethal.attackPenalty).toBe(-3);
        expect(nonLethal.savePenalty).toBe(-3);
        expect(nonLethal.skillPenalty).toBe(-3);
        expect(nonLethal.abilityCheckPenalty).toBe(-3);
        expect(nonLethal.cmdPenalty).toBe(-3);
        expect(nonLethal.casterLevelPenalty).toBe(-3);
        expect(nonLethal.maxHpPenalty).toBe(-15);
        expect(nonLethal.instantDeath).toBe(false);
        expect(nonLethal.fortDc24h).toBe(18);
        expect(nonLethal.recovery24hSaved).toBe(true);
      }

      const lethal = evaluateMonsterSpecialAttack({
        kind: "energy-drain",
        monsterHd: 10,
        chaMod: 3,
        targetHd: 5,
        existingNegativeLevels: 3,
        incomingNegativeLevels: 2,
      });
      if (lethal?.kind === "energy-drain") {
        expect(lethal.totalNegativeLevels).toBe(5);
        expect(lethal.maxHpPenalty).toBe(-25);
        expect(lethal.instantDeath).toBe(true);
      }
    });

    it("Bleed uses max non-stacking and stops on Heal DC 15 or magical HP healing", () => {
      const merged = evaluateMonsterSpecialAttack({
        kind: "bleed",
        existingBleed: 5,
        incomingBleed: 3,
        healCheckRoll: 14,
      });
      if (merged?.kind === "bleed") {
        expect(merged.activeBleed).toBe(5);
        expect(merged.damageOnTurnStart).toBe(5);
        expect(merged.stopped).toBe(false);
      }

      const healStopped = evaluateMonsterSpecialAttack({
        kind: "bleed",
        existingBleed: 2,
        incomingBleed: 6,
        healCheckRoll: 15,
      });
      if (healStopped?.kind === "bleed") {
        expect(healStopped.activeBleed).toBe(6);
        expect(healStopped.stoppedByHealCheck).toBe(true);
        expect(healStopped.stopped).toBe(true);
        expect(healStopped.damageOnTurnStart).toBe(0);
        expect(healStopped.bleedAfterStopCheck).toBe(0);
      }

      const magicStopped = evaluateMonsterSpecialAttack({
        kind: "bleed",
        existingBleed: 4,
        incomingBleed: 4,
        magicalHealingApplied: true,
      });
      if (magicStopped?.kind === "bleed") {
        expect(magicStopped.stoppedByMagicalHealing).toBe(true);
        expect(magicStopped.stopped).toBe(true);
        expect(magicStopped.bleedAfterStopCheck).toBe(0);
      }
    });
  });
});
