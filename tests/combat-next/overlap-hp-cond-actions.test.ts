import { describe, expect, it } from "vitest";
import {
  computeStabilizeCheckParams,
  evaluateHpStateTransition,
  extractActorLifeState,
  isActorDeadOrDestroyed,
} from "../../module/combat-next/hp-state-machine";
import {
  drainTempHpByPriority,
  previewTrackedHpAdjustment,
  type HpAdjustmentActorSnapshot,
} from "../../module/combat-next/hp-adjustment";
import {
  evaluateFastHealingTick,
  evaluateRegenerationTick,
  evaluateSpecialSensesDetection,
} from "../../module/combat-next/universal-monster-rules";
import {
  applyTrackedConditionInstance,
  escalateCondition,
  evaluateNonlethalThresholds,
  evaluatePsychicInceptionBypass,
  hasImmunityToCondition,
  isConditionOrTraitImmune,
  resolveEffectiveTrackedConditions,
  tickTrackedConditionInstances,
} from "../../module/combat-next/conditions-next";
import {
  evaluateAlchemistMutagen,
  evaluateBrawlerMartialFlexibility,
  evaluateChallenge,
  evaluateDebilitatingInjury,
  evaluateGunslingerGrit,
  evaluateInvestigatorInspiration,
  evaluateMediumSpiritSurge,
  evaluateMonkKiPool,
  evaluatePrecisionRiderDice,
  evaluateRageEndEffects,
  evaluateShifterClawsAndAspect,
  evaluateSkaldInspiredRage,
  evaluateSmiteGood,
  evaluateSpontaneousConversion,
  evaluateStanceMutualExclusion,
  evaluateSynthesistEidolonTempHp,
  evaluateTargetedScalingStance,
  evaluateTouchOfCorruption,
  evaluateVersatilePerformance,
  evaluateWarpriestFervor,
  evaluateWarpriestSacredArmor,
  evaluateWarpriestSacredWeapon,
  evaluateWeaponClassDamageStat,
  evaluateWitchHex,
  evaluateWizardOppositionSlotCost,
  resolveRageProfile,
} from "../../module/combat-next/class-actions-engine";

describe("Overlap Remediation: HP State Machine (Hard to Kill, Diehard, Ferocity, Orc Ferocity)", () => {
  it("enforces Mythic Hard to Kill (-2*Con death threshold and auto-stabilization below 0 HP)", () => {
    const mythicState = { conScore: 14, mythicTier: 1 };
    const atMinus14 = isActorDeadOrDestroyed(-14, mythicState);
    expect(atMinus14.isDead).toBe(false);
    expect(atMinus14.deathThreshold).toBe(-28);

    const atMinus27 = isActorDeadOrDestroyed(-27, mythicState);
    expect(atMinus27.isDead).toBe(false);

    const atMinus28 = isActorDeadOrDestroyed(-28, mythicState);
    expect(atMinus28.isDead).toBe(true);
    expect(atMinus28.reason).toBe("negative-con-hp");

    const drop = evaluateHpStateTransition(
      { hp: 10, maxHp: 60 },
      { hp: -18, maxHp: 60 },
      mythicState,
    );
    expect(drop.isDead).toBe(false);
    expect(drop.lifeState).toBe("stable");
    expect(drop.autoStabilized).toBe(true);
    expect(drop.conditionsToApply).toContain("stable");
    expect(drop.conditionsToApply).toContain("unconscious");
    expect(drop.conditionsToApply).not.toContain("dying");

    // Extract from mock Foundry actor with mythicTier and check stabilize eligibility
    const mythicActor = {
      system: {
        abilities: { con: { total: 14, mod: 2 } },
        attributes: { hp: { value: -18 } },
        details: { mythicTier: 2 },
      },
      statuses: new Set<string>(),
      items: [],
    };
    const extracted = extractActorLifeState(mythicActor);
    expect(extracted.hasHardToKill).toBe(true);
    const stab = computeStabilizeCheckParams(mythicActor);
    expect(stab.eligible).toBe(false);
    expect(stab.reason).toBe("already-stable");
  });

  it("enforces RAW Diehard (CRB p. 122: auto-stabilize below 0 HP and act as disabled/staggered)", () => {
    const drop = evaluateHpStateTransition(
      { hp: 8, maxHp: 40 },
      { hp: -5, maxHp: 40 },
      { conScore: 14 },
      { hasDiehard: true },
    );
    expect(drop.isDead).toBe(false);
    expect(drop.lifeState).toBe("disabled");
    expect(drop.autoStabilized).toBe(true);
    expect(drop.consciousBelowZero).toBe(true);
    expect(drop.bleedsEachRound).toBe(false);
    expect(drop.conditionsToApply).toContain("disabled");
    expect(drop.conditionsToApply).toContain("staggered");
    expect(drop.conditionsToApply).toContain("stable");
    expect(drop.conditionsToApply).not.toContain("dying");
    expect(drop.conditionsToApply).not.toContain("unconscious");

    // Diehard actor does not need stabilize checks
    const diehardActor = {
      system: {
        abilities: { con: { total: 14, mod: 2 } },
        attributes: { hp: { value: -5 } },
      },
      statuses: new Set(["disabled", "staggered"]),
      items: [{ type: "feat", name: "Diehard" }],
    };
    const stab = computeStabilizeCheckParams(diehardActor);
    expect(stab.eligible).toBe(false);
    expect(stab.reason).toBe("already-stable");

    // Healing above 0 HP clears disabled & staggered cleanly
    const recover = evaluateHpStateTransition(
      { hp: -5, maxHp: 40 },
      { hp: 5, maxHp: 40 },
      { conScore: 14, hasDiehard: true, statuses: new Set(["disabled", "staggered", "stable"]) },
      { isHealing: true, lethalHealingAmount: 10 },
    );
    expect(recover.lifeState).toBe("alive");
    expect(recover.conditionsToClear).toContain("disabled");
    expect(recover.conditionsToClear).toContain("staggered");
  });

  it("enforces Bestiary Ferocity (conscious & staggered while still dying/bleeding) and Orc Ferocity (1 round once/day)", () => {
    // Ferocity: stays conscious & staggered while dying/bleeding 1/round
    const ferocityDrop = evaluateHpStateTransition(
      { hp: 10, maxHp: 30 },
      { hp: -4, maxHp: 30 },
      { conScore: 14, hasFerocity: true },
    );
    expect(ferocityDrop.lifeState).toBe("dying");
    expect(ferocityDrop.consciousBelowZero).toBe(true);
    expect(ferocityDrop.bleedsEachRound).toBe(true);
    expect(ferocityDrop.conditionsToApply).toContain("dying");
    expect(ferocityDrop.conditionsToApply).toContain("staggered");
    expect(ferocityDrop.conditionsToApply).not.toContain("unconscious");

    // Ferocity actor STILL needs stabilize checks (unlike Diehard)
    const orcBoar = {
      system: {
        abilities: { con: { total: 14, mod: 2 } },
        attributes: { hp: { value: -4 } },
      },
      statuses: new Set(["dying", "staggered"]),
      items: [{ type: "feat", name: "Ferocity" }],
    };
    expect(computeStabilizeCheckParams(orcBoar).eligible).toBe(true);

    // Orc Ferocity: first drop below 0 HP triggers 1 round conscious disabled/staggered
    const orcFirst = evaluateHpStateTransition(
      { hp: 5, maxHp: 25 },
      { hp: -3, maxHp: 25 },
      { conScore: 12, hasOrcFerocity: true, orcFerocityUsedToday: false },
    );
    expect(orcFirst.lifeState).toBe("disabled");
    expect(orcFirst.orcFerocityTriggered).toBe(true);
    expect(orcFirst.consciousBelowZero).toBe(true);
    expect(orcFirst.conditionsToApply).toContain("disabled");
    expect(orcFirst.conditionsToApply).toContain("staggered");
    expect(orcFirst.conditionsToApply).not.toContain("unconscious");

    // After 1 round / already used today: falls unconscious and dying
    const orcExpired = evaluateHpStateTransition(
      { hp: -3, maxHp: 25 },
      { hp: -3, maxHp: 25 },
      { conScore: 12, hasOrcFerocity: true, orcFerocityUsedToday: true, orcFerocityActiveThisRound: false },
    );
    expect(orcExpired.lifeState).toBe("dying");
    expect(orcExpired.orcFerocityTriggered).toBe(false);
    expect(orcExpired.conditionsToApply).toContain("dying");
    expect(orcExpired.conditionsToApply).toContain("unconscious");
  });
});

describe("Overlap Remediation: HP Adjustment (Kineticist Burn Floor, Temp HP Stacking/Drain, Nonlethal KO)", () => {
  it("enforces unhealable Kineticist Burn nonlethal floor during healing", () => {
    const kineticist: HpAdjustmentActorSnapshot = {
      name: "Klara",
      hpCurrent: 20,
      hpMax: 50,
      hpTemp: 0,
      hpNonlethal: 25, // 15 unhealable Burn (3 burn * L5) + 10 combat nonlethal
      burnPoints: 3,
      characterLevel: 5,
      dualHeal: true,
    };

    const heal = previewTrackedHpAdjustment(kineticist, {
      mode: "heal",
      amount: 20,
      isMagicalHealing: true,
    });
    expect(heal.after.hp).toBe(40);
    expect(heal.after.nonlethal).toBe(15); // NEVER drops below burn floor 15!
    expect(heal.burnNonlethalFloor).toBe(15);

    // Explicit burnNonlethalFloor also enforced
    const healExplicit = previewTrackedHpAdjustment(
      { ...kineticist, burnPoints: 0, burnNonlethalFloor: 18 },
      { mode: "heal", amount: 30 },
    );
    expect(healExplicit.after.nonlethal).toBe(18);
  });

  it("stacks distinct Temp HP sources, takes max on same source, drains rage_first -> eidolon -> standard, and flags Synthesist banish", () => {
    const base: HpAdjustmentActorSnapshot = {
      name: "Skirmisher",
      hpCurrent: 40,
      hpMax: 40,
      hpTemp: 12,
      tempHpSources: { "spell:false-life": 12 },
      hpNonlethal: 0,
    };

    // Distinct sources stack (Aid + False Life)
    const addAid = previewTrackedHpAdjustment(base, {
      mode: "temp-hp",
      amount: 8,
      sourceTag: "spell:aid",
    });
    expect(addAid.after.temp).toBe(20);
    expect(addAid.tempHpSourcesAfter).toEqual({ "spell:false-life": 12, "spell:aid": 8 });

    // Same source replaces with max only
    const lowerFalseLife = previewTrackedHpAdjustment(base, {
      mode: "temp-hp",
      amount: 9,
      sourceTag: "spell:false-life",
    });
    expect(lowerFalseLife.after.temp).toBe(12);
    expect(lowerFalseLife.tempHpReplaced).toBe(false);

    // Priority drain: rage_first drains BEFORE False Life
    const raging: HpAdjustmentActorSnapshot = {
      name: "Unchained Barb",
      hpCurrent: 50,
      hpMax: 50,
      hpTemp: 30,
      tempHpSources: {
        "spell:false-life": 12,
        "spell:aid": 8,
        "class:unchained-barbarian:rage": 10,
      },
      hpNonlethal: 0,
    };
    const hit1 = previewTrackedHpAdjustment(raging, {
      mode: "damage",
      amount: 8,
      resolveDefenses: false,
    });
    expect(hit1.tempConsumed).toBe(8);
    expect(hit1.tempConsumedBySource).toEqual({ "class:unchained-barbarian:rage": 8 });
    expect(hit1.tempHpSourcesAfter).toEqual({
      "class:unchained-barbarian:rage": 2,
      "spell:false-life": 12,
      "spell:aid": 8,
    });
    expect(hit1.synthesistBanished).toBe(false);

    // Synthesist Eidolon priority drain: rage_first -> eidolon -> standard + banish flag at 0
    const synthDrain = drainTempHpByPriority(
      [
        { sourceTag: "spell:false-life", amount: 10, priority: "standard" },
        { sourceTag: "class:synthesist:eidolon", amount: 25, priority: "eidolon" },
        { sourceTag: "class:unchained-barbarian:rage", amount: 6, priority: "rage_first" },
      ],
      31,
    );
    expect(synthDrain.consumedBySource).toEqual({
      "class:unchained-barbarian:rage": 6,
      "class:synthesist:eidolon": 25,
    });
    expect(synthDrain.remainingSources).toEqual({ "spell:false-life": 10 });
    expect(synthDrain.eidolonTempHpDepleted).toBe(true);
    expect(synthDrain.synthesistBanished).toBe(true);
  });

  it("includes total Temp HP in nonlethal KO threshold (CRB p. 190)", () => {
    expect(evaluateNonlethalThresholds(10, 20, 15).threshold).toBe("none");
    expect(evaluateNonlethalThresholds(10, 25, 15).threshold).toBe("staggered");
    expect(evaluateNonlethalThresholds(10, 26, 15).threshold).toBe("unconscious");

    const pc: HpAdjustmentActorSnapshot = {
      name: "Kineticist",
      hpCurrent: 12,
      hpMax: 30,
      hpTemp: 10,
      hpNonlethal: 18,
    };
    const nlHit = previewTrackedHpAdjustment(pc, { mode: "nonlethal", amount: 5 });
    // nonlethal 23 > 12 + 10 = 22 -> unconscious
    expect(nlHit.nonlethalTransition.conditionToApply).toBe("unconscious");
  });
});

describe("Overlap Remediation: Universal Monster Rules (Regen/Fast Healing Burn+Ex, True Seeing, Lifesense)", () => {
  it("heals nonlethal in Regeneration & Fast Healing while respecting Burn floor and flagging Ex mundaneHealing (never clears bleed)", () => {
    const regen = evaluateRegenerationTick({
      currentHp: 30,
      maxHp: 50,
      conScore: 16,
      regenerationAmount: 10,
      suppressedBy: ["fire", "acid"],
      nonlethal: 22,
      burnPoints: 3,
      characterLevel: 5, // burn floor = 15
    });
    expect(regen.amountHealed).toBe(10);
    expect(regen.hpAfter).toBe(40);
    expect(regen.nonlethalHealed).toBe(7); // 22 -> 15 (clamped at burn floor!)
    expect(regen.nonlethalAfter).toBe(15);
    expect(regen.mundaneHealing).toBe(true);
    expect(regen.clearsBleed).toBe(false);

    // Suppressed regen heals 0 lethal & 0 nonlethal
    const suppressed = evaluateRegenerationTick({
      currentHp: 30,
      maxHp: 50,
      conScore: 16,
      regenerationAmount: 10,
      suppressedBy: ["fire"],
      incomingDamageParts: [{ damageType: "fire", amount: 5 }],
      nonlethal: 22,
      burnNonlethalFloor: 15,
    });
    expect(suppressed.amountHealed).toBe(0);
    expect(suppressed.nonlethalHealed).toBe(0);
    expect(suppressed.nonlethalAfter).toBe(22);
    expect(suppressed.mundaneHealing).toBe(true);

    // Fast healing respects burn floor & flags mundaneHealing: true
    const fh = evaluateFastHealingTick({
      currentHp: 40,
      maxHp: 40,
      conScore: 14,
      fastHealingAmount: 5,
      nonlethal: 18,
      burnNonlethalFloor: 15,
    });
    expect(fh.nonlethalHealed).toBe(3);
    expect(fh.nonlethalAfter).toBe(15);
    expect(fh.mundaneHealing).toBe(true);
    expect(fh.clearsBleed).toBe(false);
  });

  it("lets True Seeing pierce Deeper Darkness (magical darkness) and requires Line of Effect for Lifesense", () => {
    const trueSeeingDark = evaluateSpecialSensesDetection({
      senses: { trueSeeingFt: 120 },
      distanceFt: 30,
      target: { inMagicalDarkness: true },
    });
    expect(trueSeeingDark.detected).toBe(true);
    expect(trueSeeingDark.pinpointed).toBe(true);
    expect(trueSeeingDark.effectiveConcealmentPercent).toBe(0);
    expect(trueSeeingDark.sensesTriggered).toContain("true-seeing");

    // True Seeing does NOT pierce Fog or out-of-range magical darkness
    const trueSeeingFog = evaluateSpecialSensesDetection({
      senses: { trueSeeingFt: 120 },
      distanceFt: 30,
      target: { inFog: true },
    });
    expect(trueSeeingFog.effectiveConcealmentPercent).toBe(50);

    const trueSeeingOutOfRange = evaluateSpecialSensesDetection({
      senses: { trueSeeingFt: 120 },
      distanceFt: 140,
      target: { inMagicalDarkness: true },
    });
    expect(trueSeeingOutOfRange.detected).toBe(false);

    // Lifesense requires Line of Effect (Bestiary p. 301)
    const lifesenseBlocked = evaluateSpecialSensesDetection({
      senses: { lifesenseFt: 60 },
      distanceFt: 20,
      target: { isLiving: true, hasLineOfEffect: false },
    });
    expect(lifesenseBlocked.detected).toBe(false);
    expect(lifesenseBlocked.pinpointed).toBe(false);

    const lifesenseClear = evaluateSpecialSensesDetection({
      senses: { lifesenseFt: 60 },
      distanceFt: 20,
      target: { isLiving: true, hasLineOfEffect: true },
    });
    expect(lifesenseClear.detected).toBe(true);
    expect(lifesenseClear.sensesTriggered).toContain("lifesense");
  });
});

describe("Overlap Remediation: Conditions (Aura of Cowardice, Dirge of Doom, Psychic Inception)", () => {
  it("strips fear immunity ONLY under Aura of Cowardice while preserving mind-affecting immunity on Undead/Construct/Ooze/Plant/Mindless Vermin", () => {
    // Living Paladin with Aura of Courage -> stripped by Aura of Cowardice
    expect(hasImmunityToCondition("shaken", {
      hasPaladinAuraOfCourage: true,
      fearImmunitySuppressed: true,
    })).toBe(false);

    // Undead, Construct, Ooze, Plant, Mindless Vermin keep mind-affecting immunity!
    for (const ctype of ["undead", "construct", "ooze", "plant", "vermin"] as const) {
      expect(hasImmunityToCondition("shaken", {
        creatureTypes: [ctype],
        fearImmunitySuppressed: true,
      })).toBe(true);
      expect(isConditionOrTraitImmune("fear", undefined, {
        creatureTypes: [ctype],
        fearImmunitySuppressed: true,
      })).toBe(true);
    }

    // Intelligent vermin (isMindless: false) is NOT immune to mind-affecting/fear
    expect(hasImmunityToCondition("shaken", {
      creatureTypes: ["vermin"],
      isMindless: false,
      fearImmunitySuppressed: true,
    })).toBe(false);
  });

  it("resolves Dirge of Doom + escalating fear consistently (Dirge + Cause Fear -> frightened; Cause Fear + Dirge -> shaken)", () => {
    // Tracked condition ledger: Dirge (non-escalating) FIRST, then Cause Fear (escalating) -> frightened
    const d1 = applyTrackedConditionInstance([], {
      sourceId: "bard:dirge-of-doom",
      conditionId: "shaken",
      durationTurns: null,
      allowEscalation: false,
    });
    expect(d1.effectiveConditions).toEqual(["shaken"]);
    const d2 = applyTrackedConditionInstance(d1.instances, {
      sourceId: "spell:cause-fear",
      conditionId: "shaken",
      durationTurns: 4,
      allowEscalation: true,
    });
    expect(d2.effectiveConditions).toEqual(["frightened"]);
    expect(d2.escalated).toBe(true);

    // When Cause Fear expires after 4 rounds, downgrades cleanly back to Dirge's shaken
    const afterExpire = tickTrackedConditionInstances(d2.instances, 4);
    expect(afterExpire.effectiveConditions).toEqual(["shaken"]);

    // Reverse: Cause Fear FIRST, then Dirge (non-escalating) -> stays shaken!
    const c1 = applyTrackedConditionInstance([], {
      sourceId: "spell:cause-fear",
      conditionId: "shaken",
      durationTurns: 4,
      allowEscalation: true,
    });
    const c2 = applyTrackedConditionInstance(c1.instances, {
      sourceId: "bard:dirge-of-doom",
      conditionId: "shaken",
      durationTurns: null,
      allowEscalation: false,
    });
    expect(c2.effectiveConditions).toEqual(["shaken"]);
    expect(c2.escalated).toBe(false);

    // Two non-escalating fear sources NEVER escalate
    const twoNonEsc = resolveEffectiveTrackedConditions([
      { sourceId: "bard:dirge-of-doom", conditionId: "shaken", remainingTurns: null, allowEscalation: false },
      { sourceId: "skill:demoralize", conditionId: "shaken", remainingTurns: 2, allowEscalation: false },
    ]);
    expect(twoNonEsc.effectiveConditions).toEqual(["shaken"]);

    // escalateCondition matches both directions
    expect(escalateCondition(["shaken"], "shaken", { allowFearEscalation: true }).conditions).toEqual(["frightened"]);
    expect(escalateCondition(["shaken"], "shaken", { allowFearEscalation: false }).conditions).toEqual(["shaken"]);
  });

  it("gates Mesmerist Psychic Inception mind-affecting bypass strictly behind active Hypnotic Stare", () => {
    const off = evaluatePsychicInceptionBypass({ mesmeristHypnoticStareActive: false, mesmeristPsychicInception: true });
    expect(off.active).toBe(false);
    expect(off.targetSaveBonus).toBe(0);

    const on = evaluatePsychicInceptionBypass({ mesmeristHypnoticStareActive: true, mesmeristPsychicInception: true });
    expect(on.active).toBe(true);
    expect(on.bypassesMindAffecting).toBe(true);
    expect(on.targetSaveBonus).toBe(2);
    expect(on.nonDamageIgnoreChancePercent).toBe(50);

    // Undead without Stare -> immune to confused & shaken
    expect(hasImmunityToCondition("confused", {
      creatureTypes: ["undead"],
      mesmeristHypnoticStareActive: false,
      mesmeristPsychicInception: true,
    })).toBe(true);

    // Undead WITH Stare + Psychic Inception -> bypasses mind-affecting immunity for confused & shaken, NOT paralyzed
    expect(hasImmunityToCondition("confused", {
      creatureTypes: ["undead"],
      mesmeristHypnoticStareActive: true,
      mesmeristPsychicInception: true,
    })).toBe(false);
    expect(hasImmunityToCondition("shaken", {
      creatureTypes: ["undead"],
      mesmeristHypnoticStareActive: true,
      mesmeristPsychicInception: true,
    })).toBe(false);
    expect(hasImmunityToCondition("paralyzed", {
      creatureTypes: ["undead"],
      mesmeristHypnoticStareActive: true,
      mesmeristPsychicInception: true,
    })).toBe(true);
  });
});

describe("Overlap Remediation: Class Actions Engine Fixes & Generalized Class Turn Loops", () => {
  it("enforces Rage vs Bloodrage mutual exclusion, Unchained Rage end-drop preserving False Life, 1-min cooldown, and Synthesist banish", () => {
    const conflict = evaluateStanceMutualExclusion({
      activeModes: ["self:mode:rage"],
      requestedMode: "self:mode:bloodrage",
    });
    expect(conflict.allowed).toBe(false);
    expect(conflict.conflictingModes).toEqual(["self:mode:rage"]);

    const brBlocked = resolveRageProfile({
      isUnchainedBarbarian: false,
      classTag: "Bloodrager",
      classLevel: 4,
      activeModes: ["self:mode:rage"],
    });
    expect(brBlocked.blockedByMutualExclusion).toBe(true);

    // Unchained Rage via camelCase tag + 1-min (10-round) re-rage Temp HP cooldown
    const reRageBlocked = resolveRageProfile({
      isUnchainedBarbarian: false,
      classTag: "barbarianUnchained",
      classLevel: 5,
      roundsSinceLastRageEnd: 4,
    });
    expect(reRageBlocked.variant).toBe("unchained-barbarian");
    expect(reRageBlocked.tempHpGain).toBe(0);
    expect(reRageBlocked.tempHpBlockedByCooldown).toBe(true);

    const reRageReady = resolveRageProfile({
      isUnchainedBarbarian: false,
      classTag: "barbarianUnchained",
      classLevel: 5,
      roundsSinceLastRageEnd: 10,
    });
    expect(reRageReady.tempHpGain).toBe(10);
    expect(reRageReady.tempHpBlockedByCooldown).toBe(false);

    // Unchained Rage end-drop strips ONLY remaining Rage Temp HP (2), preserving False Life (12)
    const rageEnd = evaluateRageEndEffects({
      isUnchainedBarbarian: true,
      classLevel: 5,
      roundsRaged: 2,
      currentHp: 45,
      currentTempHp: 14,
      tempHpSources: { "class:unchained-barbarian:rage": 2, "spell:false-life": 12 },
    });
    expect(rageEnd.tempHpRemoved).toBe(2);
    expect(rageEnd.projectedTempHp).toBe(12);
    expect(rageEnd.nonRageTempHpPreserved).toBe(12);
    expect(rageEnd.tempHpSourcesAfter).toEqual({ "spell:false-life": 12 });
    expect(rageEnd.rageTempHpCooldownRounds).toBe(10);

    // Synthesist zero-Temp-HP banish + Fused Link save
    const banished = evaluateSynthesistEidolonTempHp({
      eidolonTempHpBefore: 20,
      damageApplied: 25,
      otherTempHp: 8,
      summonerCurrentHp: 30,
    });
    expect(banished.eidolonTempHpAfter).toBe(0);
    expect(banished.otherTempHpAfter).toBe(3);
    expect(banished.banished).toBe(true);

    const saved = evaluateSynthesistEidolonTempHp({
      eidolonTempHpBefore: 20,
      damageApplied: 20,
      summonerCurrentHp: 30,
      fusedLinkSacrificeHp: 1,
    });
    expect(saved.eidolonTempHpAfter).toBe(1);
    expect(saved.summonerHpAfter).toBe(29);
    expect(saved.fusedLinkPreventedBanish).toBe(true);
    expect(saved.banished).toBe(false);
  });

  it("populates Greater and Grand Cognatogen secondary/tertiary stats and fixes Unchained Monk L3 Ki Strike (magic)", () => {
    const greaterCog = evaluateAlchemistMutagen({
      variant: "str",
      secondaryVariant: "dex",
      tier: "greater",
      isCognatogen: true,
    });
    expect(greaterCog.abilityDeltas).toEqual({ int: 6, str: -2, wis: 4, dex: -2 });
    expect(greaterCog.naturalArmorBonus).toBe(4);

    const grandCog = evaluateAlchemistMutagen({
      variant: "str",
      secondaryVariant: "dex",
      tier: "grand",
      isCognatogen: true,
    });
    expect(grandCog.abilityDeltas).toEqual({ int: 8, str: -2, wis: 6, dex: -2, cha: 4, con: -2 });
    expect(grandCog.naturalArmorBonus).toBe(6);

    const ucMonkL3 = evaluateMonkKiPool({ monkLevel: 3, abilityMod: 3, currentKi: 4, classTag: "monkUnchained" });
    expect(ucMonkL3.unlocked).toBe(true);
    expect(ucMonkL3.drBypassTraits).toContain("magic");

    const chainedMonkL3 = evaluateMonkKiPool({ monkLevel: 3, abilityMod: 3, currentKi: 4, isUnchained: false });
    expect(chainedMonkL3.unlocked).toBe(false);
    expect(chainedMonkL3.drBypassTraits).toEqual([]);
  });

  it("evaluates Antipaladin Smite Good & Touch of Corruption and Cavalier/Samurai Challenge + Resolve", () => {
    const smite = evaluateSmiteGood({
      antipaladinLevel: 7,
      chaMod: 4,
      targetIsGood: true,
      targetCreatureTypes: ["outsider"],
      isFirstHit: true,
    });
    expect(smite.maxDailyUses).toBe(3);
    expect(smite.attackBonus).toBe(4);
    expect(smite.damageBonus).toBe(14);
    expect(smite.bypassAllDr).toBe(true);

    const toc = evaluateTouchOfCorruption({
      antipaladinLevel: 6,
      chaMod: 3,
      targetIsUndead: false,
      ownedCruelties: ["shaken", "staggered", "blinded"],
      selectedCruelties: ["shaken", "staggered", "blinded"],
    });
    expect(toc.formula).toBe("3d6");
    expect(toc.crueltySaveDc).toBe(16);
    expect(toc.appliedCruelties).toEqual(["shaken", "staggered"]); // blinded requires L12

    const samurai = evaluateChallenge({
      classTag: "Samurai",
      classLevel: 9,
      isTargetChallenged: true,
      attackerIsChallengedTarget: false,
      resolveMode: "greater-resolve",
    });
    expect(samurai.meleeDamageBonus).toBe(9);
    expect(samurai.effectiveAcPenalty).toBe(-2);
    expect(samurai.resolve?.greaterResolveUnlocked).toBe(true);
    expect(samurai.resolve?.rerollsFortOrWillSave).toBe(true);
    expect(samurai.resolve?.maxDailyUses).toBe(5);
  });

  it("evaluates generalized TargetedScalingStance and PrecisionRiderDice across Investigator, Slayer, Ranger, Swashbuckler, Mesmerist, and Vigilante", () => {
    const studiedCombat = evaluateTargetedScalingStance({ kind: "studied-combat", classLevel: 8, intMod: 4 });
    expect(studiedCombat.attackBonus).toBe(4);
    expect(studiedCombat.damageBonus).toBe(4);
    expect(studiedCombat.bonusType).toBe("insight");

    const studiedTarget = evaluateTargetedScalingStance({ kind: "studied-target", classLevel: 10 });
    expect(studiedTarget.attackBonus).toBe(3);
    expect(studiedTarget.actionCost).toBe("swift");
    expect(studiedTarget.maxSimultaneousTargets).toBe(3);

    const favoredEnemy = evaluateTargetedScalingStance({
      kind: "favored-enemy",
      classLevel: 10,
      targetCreatureTypes: ["undead"],
      favoredEnemies: [{ type: "undead", bonus: 6 }],
    });
    expect(favoredEnemy.attackBonus).toBe(6);
    expect(favoredEnemy.damageBonus).toBe(6);

    const quarry = evaluateTargetedScalingStance({ kind: "quarry", classTag: "Slayer", classLevel: 19 });
    expect(quarry.attackBonus).toBe(4);
    expect(quarry.autoConfirmCrits).toBe(true);
    expect(quarry.actionCost).toBe("free");

    // Precision riders
    expect(evaluatePrecisionRiderDice({ kind: "sneak-attack", classTag: "rogueUnchained", classLevel: 7 }).formula).toBe("4d6");
    expect(evaluatePrecisionRiderDice({ kind: "studied-strike", classLevel: 8 }).formula).toBe("3d6");
    expect(evaluatePrecisionRiderDice({ kind: "precise-strike", classLevel: 5, panacheRemaining: 2, spendPanacheToDouble: true }).flatBonus).toBe(10);
    expect(evaluatePrecisionRiderDice({ kind: "painful-stare", classLevel: 6, triggeredByMesmeristSelf: true }).formula).toBe("2d6+3");
    expect(evaluatePrecisionRiderDice({ kind: "hidden-strike", classLevel: 5, targetUnaware: true }).formula).toBe("3d8");
    expect(evaluatePrecisionRiderDice({ kind: "hidden-strike", classLevel: 5, targetUnaware: false }).formula).toBe("3d4");
  });

  it("evaluates Warpriest Sacred Weapon/Fervor/Sacred Armor, Skald Inspired Rage, Witch Hex, and UC Rogue Debilitating Injury", () => {
    const sw = evaluateWarpriestSacredWeapon({
      warpriestLevel: 12,
      baseWeaponEnh: 2,
      selectedProperties: ["flaming"],
    });
    expect(sw.sacredDamageDie).toBe("1d10");
    expect(sw.enhancementBudget).toBe(3);
    expect(sw.budgetResolution.valid).toBe(true);
    expect(sw.budgetResolution.finalNumericEnh).toBe(4);

    const fervor = evaluateWarpriestFervor({
      warpriestLevel: 8,
      wisMod: 4,
      mode: "swift-self-spell",
      spellTargetsSelfOnly: true,
    });
    expect(fervor.allowed).toBe(true);
    expect(fervor.actionCost).toBe("swift");
    expect(fervor.formula).toBe("3d6");

    const sa = evaluateWarpriestSacredArmor({ warpriestLevel: 13, baseArmorEnh: 2 });
    expect(sa.unlocked).toBe(true);
    expect(sa.pointBudget).toBe(3);
    expect(sa.finalNumericEnh).toBe(5);

    const declinedSkald = evaluateSkaldInspiredRage({ skaldLevel: 8, allyAccepted: false });
    expect(declinedSkald.active).toBe(false);
    expect(declinedSkald.strBonus).toBe(0);

    const barbSubSkald = evaluateSkaldInspiredRage({
      skaldLevel: 4,
      allyAccepted: true,
      allyOwnRageClassTag: "Barbarian",
      allyOwnRageLevel: 11,
    });
    expect(barbSubSkald.usedAllyOwnRageValues).toBe(true);
    expect(barbSubSkald.strBonus).toBe(6);
    expect(barbSubSkald.causesPostRageFatigue).toBe(false);
    expect(barbSubSkald.countsAsRageFeatureForPrereqs).toBe(false);

    const hex = evaluateWitchHex({
      witchLevel: 8,
      intMod: 5,
      hexId: "evil-eye",
      currentDurationRounds: 1,
      cackleUsedThisRound: true,
    });
    expect(hex.allowed).toBe(true);
    expect(hex.saveDc).toBe(19);
    expect(hex.extendedRoundsRemaining).toBe(2);

    const hexBlocked = evaluateWitchHex({
      witchLevel: 8,
      intMod: 5,
      hexId: "slumber",
      targetAlreadyTargetedWithin24h: true,
    });
    expect(hexBlocked.allowed).toBe(false);
    expect(hexBlocked.reason).toBe("locked-out-24h");

    const debil = evaluateDebilitatingInjury({
      unchainedRogueLevel: 10,
      modes: ["bewildered", "hampered", "disoriented"],
    });
    expect(debil.activeModes).toEqual(["bewildered", "hampered"]);
    expect(debil.acPenaltyVsAll).toBe(-2);
    expect(debil.acPenaltyVsRogue).toBe(-6);
    expect(debil.blocksFiveFootStep).toBe(true);
  });

  it("evaluates Versatile Performance, Finesse/Gun Training + Grit, Inspiration, Martial Flexibility, Shifter, Medium, Spontaneous Conversion, and Opposition Slots", () => {
    const vp = evaluateVersatilePerformance({
      bardLevel: 6,
      selectedCategories: ["oratory", "sing"],
      performTotals: { oratory: 14, sing: 11 },
      targetSkill: "diplomacy",
      baseSkillTotal: 7,
    });
    expect(vp.usedSubstitution).toBe(true);
    expect(vp.substitutedBy).toBe("oratory");
    expect(vp.effectiveTotal).toBe(14);

    // UC Rogue Finesse Training 1.5x (2H Elven Curve Blade) and 0.5x (off-hand)
    const finesse2h = evaluateWeaponClassDamageStat({
      classTag: "rogueUnchained",
      classLevel: 3,
      dexMod: 4,
      weaponName: "Elven Curve Blade",
      trainedWeapons: ["Elven Curve Blade"],
      grip: "2h",
    });
    expect(finesse2h.applies).toBe(true);
    expect(finesse2h.damageBonus).toBe(6);

    const finesseOff = evaluateWeaponClassDamageStat({
      classTag: "rogue (unchained)",
      classLevel: 3,
      dexMod: 4,
      weaponName: "Short Sword",
      trainedWeapons: ["Short Sword"],
      grip: "offhand",
    });
    expect(finesseOff.damageBonus).toBe(2);

    // Gunslinger Gun Training + Grit
    const gun = evaluateWeaponClassDamageStat({
      classTag: "Gunslinger",
      classLevel: 5,
      dexMod: 5,
      weaponName: "Musket",
      trainedWeapons: ["Musket"],
      grip: "ranged-firearm",
    });
    expect(gun.applies).toBe(true);
    expect(gun.damageBonus).toBe(5);
    expect(gun.preventsBrokenMisfireIncrease).toBe(true);

    const grit = evaluateGunslingerGrit({
      wisMod: -1,
      currentGrit: 0,
      event: "confirmed-crit",
      isFirearm: true,
      targetHitDice: 4,
      characterLevel: 6,
    });
    expect(grit.maxGrit).toBe(1);
    expect(grit.regained).toBe(1);

    // Investigator Inspiration
    const freeKnow = evaluateInvestigatorInspiration({
      investigatorLevel: 5,
      intMod: 4,
      currentInspiration: 3,
      checkKind: "skill",
      skillKey: "knowledge-arcana",
    });
    expect(freeKnow.isFreeUse).toBe(true);
    expect(freeKnow.remainingAfter).toBe(3);

    const atkInsp = evaluateInvestigatorInspiration({
      investigatorLevel: 10,
      intMod: 4,
      currentInspiration: 3,
      checkKind: "attack",
      hasAmazingInspiration: true,
    });
    expect(atkInsp.cost).toBe(2);
    expect(atkInsp.dieFormula).toBe("1d8");

    // Brawler Martial Flexibility
    const mf = evaluateBrawlerMartialFlexibility({
      brawlerLevel: 12,
      usesRemaining: 5,
      requestedFeats: ["Improved Trip", "Greater Trip"],
    });
    expect(mf.allowed).toBe(true);
    expect(mf.actionCost).toBe("swift");
    expect(mf.usesRemainingAfter).toBe(4);

    // Shifter Claws, Aspects & Defensive Instinct
    const shifter = evaluateShifterClawsAndAspect({
      shifterLevel: 13,
      wisMod: 4,
      armorState: "nonmetal-armor",
    });
    expect(shifter.clawDamageDie).toBe("1d10");
    expect(shifter.clawDrBypassTraits).toContain("coldIron");
    expect(shifter.defensiveInstinctAcBonus).toBe(5); // floor(4/2)=2 + floor(13/4)=3
    expect(shifter.majorAspectUnlocked).toBe(true);

    // Medium Spirit Surge & NPC lock at 5
    const surge4 = evaluateMediumSpiritSurge({ mediumLevel: 10, currentInfluence: 4 });
    expect(surge4.allowed).toBe(true);
    expect(surge4.surgeDieFormula).toBe("1d8");
    expect(surge4.influenceAfter).toBe(5);
    expect(surge4.npcLocked).toBe(true);

    const surgeLocked = evaluateMediumSpiritSurge({ mediumLevel: 10, currentInfluence: 5 });
    expect(surgeLocked.allowed).toBe(false);
    expect(surgeLocked.reason).toBe("npc-locked");

    // Spontaneous Conversion & Wizard Opposition School Slot Cost
    expect(evaluateSpontaneousConversion({ classTag: "Cleric", preparedSlotLevel: 3, clericPolarity: "positive" }).allowedFamily).toBe("cure");
    expect(evaluateSpontaneousConversion({ classTag: "Cleric", preparedSlotLevel: 3, isDomainSlot: true }).allowed).toBe(false);
    expect(evaluateSpontaneousConversion({ classTag: "Druid", preparedSlotLevel: 2 }).allowedFamily).toBe("summon-natures-ally");

    const opp = evaluateWizardOppositionSlotCost({
      spellSchool: "necromancy",
      oppositionSchools: ["necromancy", "enchantment"],
      availableSlotsAtLevel: 3,
    });
    expect(opp.slotCost).toBe(2);
    expect(opp.remainingSlotsAfter).toBe(1);

    const univ = evaluateWizardOppositionSlotCost({
      spellSchool: "necromancy",
      oppositionSchools: ["necromancy"],
      isUniversalist: true,
      availableSlotsAtLevel: 1,
    });
    expect(univ.slotCost).toBe(1);
    expect(univ.allowed).toBe(true);
  });
});
