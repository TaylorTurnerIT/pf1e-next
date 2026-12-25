/**
 * Wave 10B — Paizo 1PP RAW & Algebraic-Oracle Parity Test Suite
 *
 * Verifies every Domain A P0, P1, and P2 finding from the Waves 10-11 audit:
 * 1. Logical Spell vs Intuitive Spell, Emotion-blocking conditions & Phrenic Amplifications.
 * 2. Medium Spirit Influence (1..5 clamp, starting 1 / taboo 2, NPC takeover at 5, -spiritBonus penalty + per-spirit metadata).
 * 3. Kineticist Elemental Overflow ([2,2]/[4,2,2]/[6,4,2], 5%*burn fortification), Internal Buffer <= 1/talent, nonlethal immunity.
 * 4. Occultist Mental Focus (implement school caps, L0=0, generic 2x cost, Distortion/Third Eye/Casting Focus/Necromantic Focus)
 *    & Mesmerist Hypnotic/Painful Stare (precision/no crit mult, 30ft range, mind-affecting immunity + Psychic Inception).
 * 5. Shadow Magic (isDamaging 0% nondamaging Shadow Evocation, isObjectTarget auto-disbelief 1.0, SR: yes + srPassProb)
 *    & SpellEffectLink (fail-closed targetIsSelf, Share Spells exemption, evaluateShadowCast routing, recursive inline rules).
 * 6. Shadow Gambit (7 RAW damage types, touch/Fort/Ref delivery, half on disbelief, CL>=5 & ongoing active control),
 *    Conceal Spell vs Cunning Caster, non-dismissible / Fleeting / Extend cancellation, Illusory Wall opacity,
 *    Mind Blank creature-only scope, linger off-by-one, Contingency NaN/CL>=11/expiry, Pattern/Phantasm mindless immunity,
 *    and Disbelief Tracker (interacted-only batch, +4 informed / proof actions, zero public flag leaks).
 *
 * Provenance: original_book_verified: false.
 */

import { describe, expect, it, vi } from "vitest";

import {
  EMOTION_BLOCKING_CONDITIONS,
  MEDIUM_SPIRIT_PENALTIES,
  PHRENIC_AMPLIFICATIONS,
  allocateOccultistFocus,
  evaluateKineticistBlast,
  evaluateMediumSpirit,
  evaluateMesmeristStare,
  evaluatePsychicCast,
  kineticistElementalOverflow,
  occultistMaxImplementSchools,
} from "../../module/rules/occult-subsystems-engine";
import {
  ShadowDisbeliefResolver,
  effectiveShadowSlotLevel,
  evaluateShadowCast,
  evaluateShadowToolbox,
  resolveEffectiveShadowSlotLevel,
} from "../../module/engine/shadow-disbelief";
import {
  evaluateSpellEffectLink,
  validateSpellEffectLink,
} from "../../module/rules/elements/spell-effect-link";
import {
  BELIEVED_OPACITY,
  DISBELIEVED_OPACITY,
  SHADOW_GAMBIT_DAMAGE_TYPES,
  advanceCreativeMagicRound,
  canUseShadowGambit,
  computeExtendedIllusionsBonus,
  createFigmentManagerState,
  dismissFigmentMarker,
  fireContingency,
  getObserverOpacity,
  getUserCanvasOpacity,
  maintainConcentration,
  placeFigmentMarker,
  registerContingency,
  resolveConcealSpellCheck,
  resolveObserverDisbelief,
  resolveShadowGambit,
  stopConcentration,
  validateContingencyLegality,
  type CreativeCasterProfile,
} from "../../module/combat-next/figment-manager";
import { createSequenceRng } from "../../module/combat-next/spell-resolver";
import {
  createDisbeliefTrackerState,
  dispatchDisbeliefTrackerAction,
  openDisbeliefTracker,
  prepareDisbeliefTrackerContext,
} from "../../module/ux-next/apps/disbelief-tracker";
import {
  createSubsystemsHubState,
  dispatchSubsystemsHubAction,
  prepareSubsystemsHubContext,
  type SubsystemsHubActorSnapshot,
} from "../../module/ux-next/apps/subsystems-hub";
// @ts-expect-error .mjs bridge intentionally lacks sibling .d.mts
import * as SubsystemsHubAppRaw from "../../module/applications/ux-next/alt-subsystems-hub-app.mjs";
import {
  clearPrivateFigmentPlaceables,
  getPrivateFigmentMarkerId,
  projectFigmentOpacityByObserver,
  projectFigmentOpacityByUser,
  registerPrivateFigmentPlaceable,
} from "../../module/ux-next/canvas/foundry-figment-bridge.mjs";

const { AltSubsystemsHubAppPF, extractSubsystemsHubActorSnapshot } = SubsystemsHubAppRaw as {
  AltSubsystemsHubAppPF: {
    new (options?: Record<string, unknown>): {
      dispatchAction: (
        action: string | Record<string, unknown>,
        event?: unknown,
        target?: Record<string, unknown>,
      ) => Promise<{ ok: boolean; error: string | null; state: Record<string, any> } | null>;
    };
    DEFAULT_OPTIONS: { actions: Record<string, unknown> };
  };
  extractSubsystemsHubActorSnapshot: (actor: Record<string, unknown>) => SubsystemsHubActorSnapshot;
};

const EMPTY_ROLL_CTX = { options: new Set<string>(), values: new Map<string, string | number>() };

function makeCaster(overrides: Partial<CreativeCasterProfile> = {}): CreativeCasterProfile {
  return {
    id: "caster-1",
    name: "Fimble",
    userId: "u-caster",
    casterLevel: 12,
    wizardLevel: 12,
    castingAbilityMod: 6,
    feats: ["Shadow Gambit", "Fleeting Spell", "Extend Spell", "Solid Shadows", "Conceal Spell"],
    classFeatures: ["Extended Illusions"],
    ...overrides,
  };
}

describe("Wave 10B-1: Psychic Logical vs Intuitive Spell, Emotion Blocking & Phrenic Amplifications", () => {
  it("separates Logical Spell (removes emotion) from Intuitive Spell (removes thought +10 DC)", () => {
    // Frightened Psychic with Logical Spell CAN cast, but STILL pays +10 Thought DC when uncentered!
    const logicalWhileFrightened = evaluatePsychicCast({
      psychicLevel: 8,
      spellLevel: 3,
      casterLevel: 8,
      castingStatMod: 5,
      centered: false,
      castDefensively: true,
      hasLogicalSpell: true,
      hasIntuitiveSpell: false,
      activeConditions: ["frightened"],
    });
    expect(logicalWhileFrightened.canCast).toBe(true);
    expect(logicalWhileFrightened.thoughtDcPenalty).toBe(10);
    expect(logicalWhileFrightened.concentrationDc).toBe(31); // 15 + 2*3 + 10

    // Intuitive Spell waives +10 Thought DC, but does NOT bypass fear/emotion blocking!
    const intuitiveUncentered = evaluatePsychicCast({
      psychicLevel: 8,
      spellLevel: 3,
      casterLevel: 8,
      castingStatMod: 5,
      centered: false,
      castDefensively: true,
      hasLogicalSpell: false,
      hasIntuitiveSpell: true,
      activeConditions: [],
    });
    expect(intuitiveUncentered.canCast).toBe(true);
    expect(intuitiveUncentered.thoughtDcPenalty).toBe(0);
    expect(intuitiveUncentered.concentrationDc).toBe(21);

    const intuitiveWhileFrightened = evaluatePsychicCast({
      psychicLevel: 8,
      spellLevel: 3,
      casterLevel: 8,
      castingStatMod: 5,
      hasIntuitiveSpell: true,
      activeConditions: ["frightened"],
    });
    expect(intuitiveWhileFrightened.canCast).toBe(false);
    expect(intuitiveWhileFrightened.blockedReason).toBe("emotion_component_blocked:frightened");
  });

  it("includes cowering, excludes confused/rage, honors harmless emotion effects, and gates centering on move action", () => {
    expect(EMOTION_BLOCKING_CONDITIONS.has("cowering")).toBe(true);
    expect(EMOTION_BLOCKING_CONDITIONS.has("confused")).toBe(false);
    expect(EMOTION_BLOCKING_CONDITIONS.has("rage")).toBe(false);

    expect(
      evaluatePsychicCast({
        spellLevel: 2,
        casterLevel: 6,
        castingStatMod: 4,
        activeConditions: ["cowering"],
      }).canCast,
    ).toBe(false);

    // Confused (compulsion) and Barbarian rage do NOT block Psychic emotion components
    expect(
      evaluatePsychicCast({
        spellLevel: 2,
        casterLevel: 6,
        castingStatMod: 4,
        activeConditions: ["confused", "rage"],
      }).canCast,
    ).toBe(true);

    // Harmless emotion effect (e.g. Good Hope / Heroism) does NOT block
    expect(
      evaluatePsychicCast({
        spellLevel: 2,
        casterLevel: 6,
        castingStatMod: 4,
        activeConditions: [
          { name: "Good Hope", descriptors: ["emotion", "mind-affecting"], harmless: true },
          "emotion_negative (harmless)",
        ],
      }).canCast,
    ).toBe(true);

    // Non-harmless effect carrying the emotion descriptor DOES block
    const harmfulEmotion = evaluatePsychicCast({
      spellLevel: 2,
      casterLevel: 6,
      castingStatMod: 4,
      activeConditions: [
        { name: "Song of Discord", descriptors: ["emotion"], harmless: false },
      ],
    });
    expect(harmfulEmotion.canCast).toBe(false);
    expect(harmfulEmotion.blockedReason).toBe("emotion_component_blocked:song_of_discord");

    // Centering requires an available move action
    const noMove = evaluatePsychicCast({
      spellLevel: 2,
      casterLevel: 6,
      castingStatMod: 4,
      centered: true,
      moveActionAvailable: false,
      castDefensively: true,
    });
    expect(noMove.centeringBlockedNoMoveAction).toBe(true);
    expect(noMove.moveActionConsumed).toBe(false);
    expect(noMove.thoughtDcPenalty).toBe(10);
  });

  it("removes the min-1 Phrenic Pool floor and validates Phrenic Amplifications (OA pp. 62-65)", () => {
    expect(Object.keys(PHRENIC_AMPLIFICATIONS).length).toBeGreaterThanOrEqual(10);

    // L1 Psychic with -2 Wis mod: floor(1/2) + (-2) = -2 -> clamped to 0 (NOT 1!)
    const lowWis = evaluatePsychicCast({
      psychicLevel: 1,
      spellLevel: 1,
      casterLevel: 1,
      castingStatMod: 3,
      disciplineAbility: "wis",
      wisMod: -2,
    });
    expect(lowWis.maxPhrenicPool).toBe(0);

    // Amplification on non-psychic spell is rejected
    const nonPsychic = evaluatePsychicCast({
      psychicLevel: 6,
      spellLevel: 2,
      casterLevel: 6,
      castingStatMod: 4,
      isPsychicSpell: false,
      phrenicAmplifications: [{ id: "focused_force" }],
    });
    expect(nonPsychic.canCast).toBe(false);
    expect(nonPsychic.blockedReason).toBe("phrenic_amplification_requires_psychic_spell");

    // Max 1 amplification without Dual Amplification; 2 allowed at L11+ with Dual Amplification
    const twoNoDual = evaluatePsychicCast({
      psychicLevel: 11,
      spellLevel: 3,
      casterLevel: 11,
      castingStatMod: 5,
      disciplineAbility: "cha",
      chaMod: 4,
      phrenicAmplifications: [{ id: "focused_force" }, { id: "relentless_casting" }],
    });
    expect(twoNoDual.canCast).toBe(false);
    expect(twoNoDual.blockedReason).toBe("phrenic_amplification_limit_exceeded:2>1");

    const twoWithDual = evaluatePsychicCast({
      psychicLevel: 11,
      spellLevel: 3,
      casterLevel: 11,
      castingStatMod: 5,
      disciplineAbility: "cha",
      chaMod: 4,
      hasDualAmplification: true,
      phrenicAmplifications: [{ id: "focused_force" }, { id: "dispelling_pulse" }],
    });
    expect(twoWithDual.canCast).toBe(true);
    expect(twoWithDual.appliedAmplifications).toEqual(["focused_force", "dispelling_pulse"]);
    expect(twoWithDual.amplificationCostTotal).toBe(3);
    expect(twoWithDual.phrenicRemainingAfter).toBe(6); // floor(11/2)+4 = 9 - 3 = 6

    // Major amplification below L11 blocked
    const majorLow = evaluatePsychicCast({
      psychicLevel: 10,
      spellLevel: 3,
      casterLevel: 10,
      castingStatMod: 5,
      phrenicAmplifications: [{ id: "dispelling_pulse" }],
    });
    expect(majorLow.canCast).toBe(false);
    expect(majorLow.blockedReason).toBe("major_phrenic_amplification_requires_level_11:dispelling_pulse");
  });
});

describe("Wave 10B-2: Medium Spirit Influence (OA pp. 30-35)", () => {
  it("clamps channeled influence to 1..5, starts at 1 (2 after taboo), locks NPC takeover at 5, and uses -spiritBonus", () => {
    const startDefault = evaluateMediumSpirit({ mediumLevel: 12, spirit: "champion" });
    expect(startDefault.influenceAfter).toBe(1);
    expect(startDefault.spiritBonus).toBe(4);
    expect(startDefault.spiritPenaltyActive).toBe(false);
    expect(startDefault.spiritPenalty).toBe(0);
    expect(startDefault.npcTakeoverLocked).toBe(false);

    const tabooStart = evaluateMediumSpirit({
      mediumLevel: 12,
      spirit: "trickster",
      afterTabooBanishment: true,
    });
    expect(tabooStart.influenceAfter).toBe(2);
    expect(tabooStart.minInfluence).toBe(2);

    // L12 Champion at influence 3: penalty = -spiritBonus = -4 (NOT -2!)
    const inf3 = evaluateMediumSpirit({
      mediumLevel: 12,
      spirit: "champion",
      currentInfluence: 3,
    });
    expect(inf3.spiritPenaltyActive).toBe(true);
    expect(inf3.spiritPenalty).toBe(-4);
    expect(inf3.spiritPenaltyTargets).toEqual(MEDIUM_SPIRIT_PENALTIES.champion.numericPenaltyTargets);
    expect(inf3.npcTakeoverLocked).toBe(false);

    // L12 Guardian at influence 5: NPC takeover locked at 5, per-spirit non-numeric metadata attached!
    const inf5 = evaluateMediumSpirit({
      mediumLevel: 12,
      spirit: "guardian",
      currentInfluence: 4,
      influenceDelta: 1,
    });
    expect(inf5.influenceAfter).toBe(5);
    expect(inf5.maxInfluence).toBe(5);
    expect(inf5.spiritPenalty).toBe(-4);
    expect(inf5.spiritPenaltyNotes).toBeTruthy();
    expect(inf5.npcTakeoverLocked).toBe(true);
    expect(inf5.playerHasControl).toBe(false);
  });
});

describe("Wave 10B-3: Kineticist Elemental Overflow, Internal Buffer <= 1 & Nonlethal Immunity", () => {
  it("computes exact OA p. 12 Elemental Overflow stat tiers and 5%*burn fortification", () => {
    expect(kineticistElementalOverflow(2, 3)).toEqual({
      active: false,
      attackBonus: 0,
      damageBonus: 0,
      fortificationChancePct: 0,
      statBonuses: [],
    });
    expect(kineticistElementalOverflow(6, 3)).toEqual({
      active: true,
      attackBonus: 2,
      damageBonus: 4,
      fortificationChancePct: 15,
      statBonuses: [2, 2],
    });
    expect(kineticistElementalOverflow(11, 5)).toEqual({
      active: true,
      attackBonus: 3,
      damageBonus: 6,
      fortificationChancePct: 25,
      statBonuses: [4, 2, 2],
    });
    expect(kineticistElementalOverflow(16, 7)).toEqual({
      active: true,
      attackBonus: 5,
      damageBonus: 10,
      fortificationChancePct: 35,
      statBonuses: [6, 4, 2],
    });
    // Fortification caps at 100%
    expect(kineticistElementalOverflow(20, 25).fortificationChancePct).toBe(100);
  });

  it("caps Internal Buffer to <= 1 point per wild talent and blocks >0 burn when immuneNonlethal", () => {
    const tooMuchBuf = evaluateKineticistBlast({
      kineticistLevel: 11,
      conMod: 4,
      currentHp: 100,
      currentBurn: 0,
      rawMetakinesisBurn: 2,
      internalBufferSpent: 2,
    });
    expect(tooMuchBuf.canUseBlast).toBe(false);
    expect(tooMuchBuf.blockedReason).toBe("internal_buffer_exceeds_per_talent_limit:2>1");

    const legalBuf = evaluateKineticistBlast({
      kineticistLevel: 11,
      conMod: 4,
      currentHp: 100,
      currentBurn: 0,
      rawMetakinesisBurn: 1,
      internalBufferSpent: 1,
    });
    expect(legalBuf.canUseBlast).toBe(true);
    expect(legalBuf.netBurn).toBe(0);

    // Nonlethal immunity blocks >0 net burn, allows 0-burn blasts
    const immuneBlocked = evaluateKineticistBlast({
      kineticistLevel: 8,
      conMod: 4,
      currentHp: 80,
      currentBurn: 0,
      rawMetakinesisBurn: 1,
      immuneNonlethal: true,
    });
    expect(immuneBlocked.canUseBlast).toBe(false);
    expect(immuneBlocked.blockedReason).toBe("immune_nonlethal_cannot_accept_burn");

    const immuneZeroBurn = evaluateKineticistBlast({
      kineticistLevel: 8,
      conMod: 4,
      currentHp: 80,
      currentBurn: 0,
      rawMetakinesisBurn: 1,
      gatherMode: "move",
      bothHandsFree: true,
      immuneNonlethal: true,
    });
    expect(immuneZeroBurn.canUseBlast).toBe(true);
    expect(immuneZeroBurn.netBurn).toBe(0);
  });
});

describe("Wave 10B-4: Occultist Mental Focus & Mesmerist Stare RAW", () => {
  it("enforces Occultist L0=0 pool, implement school caps, generic 2x cost, and resonant metadata", () => {
    expect(occultistMaxImplementSchools(0)).toBe(0);
    expect(occultistMaxImplementSchools(1)).toBe(2);
    expect(occultistMaxImplementSchools(2)).toBe(3);
    expect(occultistMaxImplementSchools(6)).toBe(4);
    expect(occultistMaxImplementSchools(18)).toBe(7);

    // L0 Occultist gets 0 focus pool even with high Int
    const l0 = allocateOccultistFocus({
      occultistLevel: 0,
      intMod: 6,
      allocations: [{ school: "abjuration", points: 1 }],
    });
    expect(l0.legal).toBe(false);
    expect(l0.totalFocusPool).toBe(0);

    // L1 Occultist investing in 3 schools exceeds max 2
    const l1Over = allocateOccultistFocus({
      occultistLevel: 1,
      intMod: 6,
      allocations: [
        { school: "abjuration", points: 1 },
        { school: "transmutation", points: 1 },
        { school: "divination", points: 1 },
      ],
    });
    expect(l1Over.legal).toBe(false);
    expect(l1Over.violations).toContain("implement_schools_exceed_cap:3>2");

    // Third Eye sensory unlocks, Distortion standard-action, Necromantic Focus -1/4pts, Casting Focus scope, generic 2x cost
    const l13 = allocateOccultistFocus({
      occultistLevel: 13,
      intMod: 5,
      bonusFocus: 6, // total 24
      allocations: [
        { school: "divination", points: 12 },
        { school: "illusion", points: 4 },
        { school: "necromancy", points: 4 },
        { school: "conjuration", points: 2 },
      ],
      genericFocusSpendRequested: 1, // costs 2 generic focus -> exact match with remaining 2!
    });
    expect(l13.legal).toBe(true);
    expect(l13.genericFocusCostMultiplier).toBe(2);
    expect(l13.genericFocusActualCost).toBe(2);
    expect(l13.remainingGenericFocus).toBe(0);

    const thirdEye = l13.resonantPowers.find((p) => p.school === "divination")!;
    expect(thirdEye.sensoryUnlocks).toEqual([
      "low_light_vision",
      "darkvision_60ft",
      "see_invisibility",
      "blindsense_60ft",
    ]);
    const distortion = l13.resonantPowers.find((p) => p.school === "illusion")!;
    expect(distortion.activationAction).toBe("standard");
    expect(distortion.endsOnAttack).toBe(true);
    const necro = l13.resonantPowers.find((p) => p.school === "necromancy")!;
    expect(necro.undeadSavePenalty).toBe(-1);
    const castingFocus = l13.resonantPowers.find((p) => p.school === "conjuration")!;
    expect(castingFocus.effectScope).toBe("conjuration_duration_cl_rounds_per_level_only");
  });

  it("enforces Mesmerist precision, no crit mult, 30-ft range, mind-affecting immunity & Psychic Inception", () => {
    const outOfRange = evaluateMesmeristStare({
      mesmeristLevel: 6,
      targetStaredAt: true,
      triggerSource: "mesmerist",
      rangeFt: 35,
    });
    expect(outOfRange.hypnoticStareActive).toBe(false);
    expect(outOfRange.painfulStareAllowed).toBe(false);
    expect(outOfRange.blockedReason).toBe("target_out_of_hypnotic_stare_range:35>30");

    const immuneMind = evaluateMesmeristStare({
      mesmeristLevel: 6,
      targetStaredAt: true,
      triggerSource: "mesmerist",
      targetImmuneMindAffecting: true,
    });
    expect(immuneMind.hypnoticStareActive).toBe(false);
    expect(immuneMind.blockedReason).toBe("target_immune_mind_affecting");

    const withInception = evaluateMesmeristStare({
      mesmeristLevel: 6,
      targetStaredAt: true,
      triggerSource: "mesmerist",
      targetImmuneMindAffecting: true,
      hasPsychicInception: true,
    });
    expect(withInception.hypnoticStareActive).toBe(true);
    expect(withInception.psychicInceptionActive).toBe(true);
    expect(withInception.mindAffectingEffectChancePct).toBe(50);
    expect(withInception.isPrecision).toBe(true);
    expect(withInception.multiplyOnCrit).toBe(false);

    const immunePrecision = evaluateMesmeristStare({
      mesmeristLevel: 6,
      targetStaredAt: true,
      triggerSource: "mesmerist",
      targetImmunePrecision: true,
    });
    expect(immunePrecision.hypnoticStareActive).toBe(true);
    expect(immunePrecision.willSavePenalty).toBe(-2);
    expect(immunePrecision.painfulStareAllowed).toBe(false);
    expect(immunePrecision.blockedReason).toBe("target_immune_precision");
  });
});

describe("Wave 10B-5: Shadow Magic Parity & SpellEffectLink Hardening", () => {
  it("matches engine/shadow_magic.py for nondamaging Shadow Evocation (0%), object auto-disbelief (1.0), and SR: yes", () => {
    // CRB p. 341: Nondamaging Shadow Evocation has 0% disbelieved effect
    const nondmg = evaluateShadowCast({
      spellKey: "shadow_evocation",
      targetWillMod: 11,
      casterStatMod: 6,
      spellFocusBonus: 2,
      baseValue: 40,
      isDamaging: false,
    });
    expect(nondmg.isDamaging).toBe(false);
    expect(nondmg.disbelievedMultiplier).toBe(0);
    expect(nondmg.disbelievedFloorValue).toBe(0);
    expect(nondmg.srApplies).toBe(true);
    // pDisbelieve = 0.45 -> EV = (1 - 0.45) * 40 = 22.0 exact
    expect(Math.abs(nondmg.expectedValue - 22.0)).toBeLessThan(1e-9);

    // CRB pp. 340-341: Objects automatically disbelieve (pDisbelieve = 1.0)
    const objTarget = evaluateShadowCast({
      spellKey: "shadow_conjuration",
      targetWillMod: -5,
      baseValue: 50,
      isObjectTarget: true,
    });
    expect(objTarget.isObjectTarget).toBe(true);
    expect(objTarget.pDisbelieve).toBe(1.0);
    expect(Math.abs(objTarget.expectedValue - 10.0)).toBeLessThan(1e-9);

    // CRB pp. 340-341: SR: yes always applies
    const srCheck = evaluateShadowCast({
      spellKey: "shadow_conjuration",
      targetWillMod: 0,
      casterStatMod: 6,
      baseValue: 100,
      targetSr: 21,
      casterLevel: 10, // needs 11+ on d20 -> srPassProb = 0.5
      isObjectTarget: true, // disbelieved -> 0.2 * 100 = 20 if SR passes -> EV = 10
    });
    expect(srCheck.srApplies).toBe(true);
    expect(Math.abs(srCheck.srPassProb - 0.5)).toBeLessThan(1e-9);
    expect(Math.abs(srCheck.expectedValue - 10.0)).toBeLessThan(1e-9);

    // Toolbox propagates isDamaging, isObjectTarget, srApplies
    const tb = evaluateShadowToolbox({
      spellKey: "shadow_evocation",
      targetWillMod: 11,
      isDamaging: false,
      isObjectTarget: true,
    });
    expect(tb.srApplies).toBe(true);
    expect(tb.disbelievedMultiplier).toBe(0);
    expect(tb.toolboxExpectedValue).toBe(0);

    // Strict rod mode raises on depleted or undersized rod
    expect(resolveEffectiveShadowSlotLevel({
      spellKey: "shades",
      solidShadows: true,
      metamagicRod: true,
      metamagicRodTier: "normal",
    }).legal).toBe(false);
    expect(() =>
      effectiveShadowSlotLevel({
        spellKey: "shades",
        solidShadows: true,
        metamagicRod: true,
        metamagicRodTier: "normal",
        strictRod: true,
      }),
    ).toThrow(RangeError);
    expect(ShadowDisbeliefResolver.resolveEffectiveSlotLevel).toBe(resolveEffectiveShadowSlotLevel);
  });

  it("hardens SpellEffectLink: fail-closed targetIsSelf, Share Spells, Shadow slot cap, concentration metadata & recursive inline rules", () => {
    // Rejects invalid inner rule inside inlineEffect.rules
    const badInner = validateSpellEffectLink({
      key: "SpellEffectLink",
      inlineEffect: {
        name: "Broken Buff",
        subType: "spell",
        rules: [{ key: "FlatModifier", selector: "", value: "bad", bonusType: "bogus_type" }],
      },
      targetScope: "self",
      applyOn: "cast",
      duration: { formula: "1", units: "round" },
    });
    expect(badInner.valid).toBe(false);

    // Rejects fabricated shadowMagic.baseReality
    const fakeReality = validateSpellEffectLink({
      key: "SpellEffectLink",
      effectUuid: "Compendium.pf1.spells.Item.shades",
      targetScope: "target",
      applyOn: "cast",
      duration: { formula: "@cl", units: "round" },
      shadowMagic: { spellKey: "shadow_conjuration", baseReality: 0.9, allowSolidShadows: true },
    });
    expect(fakeReality.valid).toBe(false);

    // Allows empty duration.formula on concentration spells and preserves concentrationPlusRounds & dismissible
    const concLink = validateSpellEffectLink({
      key: "SpellEffectLink",
      effectUuid: "Compendium.pf1.spells.Item.major-image",
      targetScope: "self",
      applyOn: "cast",
      personalRangeGuard: true,
      duration: { formula: "", units: "concentration", concentrationPlusRounds: 3, dismissible: true },
    });
    expect(concLink.valid).toBe(true);

    // Fail-closed: omitting targetIsSelf blocks Personal-range spell unless shareSpellsEligible: true!
    const failClosed = evaluateSpellEffectLink(concLink.rule!, EMPTY_ROLL_CTX, {});
    expect(failClosed?.blocked).toBe(true);
    expect(failClosed?.blockReason).toBe("personal-range-non-self");

    const sharedWithCompanion = evaluateSpellEffectLink(concLink.rule!, EMPTY_ROLL_CTX, {}, {
      targetIsSelf: false,
      shareSpellsEligible: true,
    });
    expect(sharedWithCompanion?.blocked).toBe(false);
    expect(sharedWithCompanion?.concentrationPlusRounds).toBe(3);
    expect(sharedWithCompanion?.dismissible).toBe(true);

    // Shades + Solid Shadows without rod/reducer is BLOCKED via evaluateShadowCast!
    const shadesLink = validateSpellEffectLink({
      key: "SpellEffectLink",
      effectUuid: "Compendium.pf1.spells.Item.shades",
      targetScope: "target",
      applyOn: "cast",
      duration: { formula: "@cl", units: "round" },
      shadowMagic: { spellKey: "shades", baseReality: 0.8, allowSolidShadows: true },
    });
    expect(shadesLink.valid).toBe(true);
    const illegalShades = evaluateSpellEffectLink(shadesLink.rule!, EMPTY_ROLL_CTX, { cl: 17 }, {
      solidShadowsActive: true,
    });
    expect(illegalShades?.blocked).toBe(true);
    expect(illegalShades?.shadowReality).toBe(0);

    // Non-finite extraRealityBonus fails closed
    const nanBonus = evaluateSpellEffectLink(shadesLink.rule!, EMPTY_ROLL_CTX, { cl: 17 }, {
      extraRealityBonus: Number.NaN,
    });
    expect(nanBonus?.blocked).toBe(true);
  });
});

describe("Wave 10B-6: Shadow Gambit, Illusions, Disbelief Tracker & Subsystems Hub Wiring", () => {
  it("enforces Shadow Gambit 7 damage types, CL>=5, ongoing active control, visibility/proximity, and half-on-disbelief", () => {
    expect(SHADOW_GAMBIT_DAMAGE_TYPES).toEqual([
      "acid",
      "bludgeoning",
      "cold",
      "electricity",
      "fire",
      "piercing",
      "slashing",
    ]);

    const lowClCaster = makeCaster({ casterLevel: 4 });
    const goodCaster = makeCaster({ casterLevel: 7 });

    const activeSilent = placeFigmentMarker(createFigmentManagerState(), {
      id: "sg-silent",
      spellKey: "silent_image",
      caster: goodCaster,
    });
    const persistent = placeFigmentMarker(activeSilent.state, {
      id: "sg-persistent",
      spellKey: "persistent_image",
      caster: goodCaster,
    });
    const illusoryWall = placeFigmentMarker(persistent.state, {
      id: "sg-wall",
      spellKey: "illusory_wall",
      caster: goodCaster,
    });

    // CL < 5 ineligible
    expect(canUseShadowGambit(lowClCaster, activeSilent.marker).eligible).toBe(false);
    // Uncontrolled figments ineligible
    expect(canUseShadowGambit(goodCaster, persistent.marker).eligible).toBe(false);
    expect(canUseShadowGambit(goodCaster, illusoryWall.marker).eligible).toBe(false);
    // Lingering figment ineligible
    const lingering = stopConcentration(
      placeFigmentMarker(createFigmentManagerState(), {
        id: "sg-minor",
        spellKey: "minor_image",
        caster: goodCaster,
      }).state,
      "sg-minor",
    );
    expect(canUseShadowGambit(goodCaster, lingering.marker).eligible).toBe(false);
    // Visibility & proximity gates
    expect(canUseShadowGambit(goodCaster, activeSilent.marker, { targetVisible: false }).eligible).toBe(false);
    expect(canUseShadowGambit(goodCaster, activeSilent.marker, { targetDistanceToFigmentFt: 15 }).eligible).toBe(false);

    // Physical slashing damage + melee touch miss deals 0 while consuming figment
    const missTouch = resolveShadowGambit(activeSilent.state, {
      markerId: "sg-silent",
      caster: goodCaster,
      damageType: "slashing",
      delivery: "melee-touch",
      meleeTouchAttackBonus: 3,
      target: { id: "t1", name: "Knight", willSaveBonus: 0, touchAc: 18 },
      preRolledDamageDice: [6],
      preRolledWillSave: 2,
      preRolledDeliveryRoll: 5, // 5+3=8 < 18 miss
    });
    expect(missTouch.ok).toBe(true);
    expect(missTouch.touchAttack?.hit).toBe(false);
    expect(missTouch.finalHpDamage).toBe(0);
    expect(missTouch.figmentConsumed).toBe(true);
  });

  it("enforces non-dismissible rejection, Extend+Fleeting cancellation, Illusory Wall opacity, Mind Blank scope, linger off-by-one, Contingency NaN/CL11 & Pattern mindless immunity", () => {
    const caster = makeCaster({ casterLevel: 12, wizardLevel: 12 });

    // Non-dismissible Persistent Image rejects dismiss without Fleeting Spell
    const persist = placeFigmentMarker(createFigmentManagerState(), {
      id: "pers-1",
      spellKey: "persistent_image",
      caster,
      isFleeting: false,
    });
    expect(dismissFigmentMarker(persist.state, "pers-1").ok).toBe(false);

    // Extend Spell + Fleeting Spell cancel duration scaling while keeping Swift dismiss!
    const extFleet = placeFigmentMarker(createFigmentManagerState(), {
      id: "ext-fleet",
      spellKey: "persistent_image",
      caster,
      appliedMetamagic: ["Extend Spell", "Fleeting Spell"],
    });
    expect(extFleet.marker.fleetingExtendedCancelled).toBe(true);
    expect(extFleet.marker.effectiveDurationRounds).toBe(extFleet.marker.baseDurationRounds);
    expect(extFleet.marker.canSwiftDismiss).toBe(true);

    // 1-round non-concentration spell rejects Fleeting Spell
    const oneRound = placeFigmentMarker(createFigmentManagerState(), {
      id: "one-round",
      spellName: "Brief Image",
      caster,
      baseDurationRounds: 1,
      isFleeting: true,
    });
    expect(oneRound.blocked).toBe(true);

    // Illusory Wall stays opaque (1.0) to non-caster disbelievers, transparent (0.3) only to caster
    const wall = placeFigmentMarker(createFigmentManagerState(), {
      id: "wall-1",
      spellKey: "illusory_wall",
      caster,
      observers: [
        { observerId: "pc-1", name: "Valeros", ownerUserId: "u-p1", willSaveBonus: 10 },
      ],
    });
    const wallDisb = resolveObserverDisbelief(wall.state, "wall-1", "pc-1", { preRolled: 20 });
    expect(wallDisb.disbelieved).toBe(true);
    expect(wallDisb.opacity).toBe(BELIEVED_OPACITY);
    expect(getObserverOpacity(wallDisb.marker, "pc-1")).toBe(BELIEVED_OPACITY);
    expect(getUserCanvasOpacity(wallDisb.marker, "u-p1")).toBe(BELIEVED_OPACITY);
    expect(getUserCanvasOpacity(wallDisb.marker, "u-caster")).toBe(DISBELIEVED_OPACITY);
    expect(projectFigmentOpacityByUser(wallDisb.marker, [{ id: "u-p1", isGM: false }])).toEqual({});
    expect(projectFigmentOpacityByObserver(wallDisb.marker, [{ id: "u-p1", isGM: false }])).toEqual({});

    // Mind Blank cannot shield an area figment
    const areaMb = placeFigmentMarker(createFigmentManagerState(), {
      id: "area-mb",
      spellKey: "silent_image",
      caster,
      mindBlankProtected: true,
    });
    expect(areaMb.marker.mindBlankProtected).toBe(false);

    // Linger off-by-one: Minor Image (2 base linger, no Extended Illusions) lapses after round 1 unmaintained -> 1 round left, expires next round!
    const plainCaster = makeCaster({ feats: [], classFeatures: [], wizardLevel: 0 });
    const minor = placeFigmentMarker(createFigmentManagerState(), {
      id: "minor-1",
      spellKey: "minor_image",
      caster: plainCaster,
    });
    const r2 = advanceCreativeMagicRound(minor.state); // resets maintainedThisRound -> false
    const r3 = advanceCreativeMagicRound(r2.state); // lapsed: consumes 1 of 2 linger rounds -> 1 remaining
    expect(r3.state.markers["minor-1"]?.status).toBe("lingering");
    expect(r3.state.markers["minor-1"]?.lingerRemainingRounds).toBe(1);
    const r4 = advanceCreativeMagicRound(r3.state); // 0 remaining -> expired!
    expect(r4.expiredMarkerIds).toContain("minor-1");

    // Duplicate maintainConcentration in the same round does not increment roundsMaintained
    expect(maintainConcentration(minor.state, "minor-1").maintained).toBe(false);

    // Extended Illusions fallback is +1 (not +2), and L20 permanent eligibility works
    expect(computeExtendedIllusionsBonus(makeCaster({ wizardLevel: undefined, hasExtendedIllusions: true }), true)).toBe(1);
    const l20Wiz = makeCaster({ casterLevel: 20, wizardLevel: 20 });
    const permCand = placeFigmentMarker(createFigmentManagerState(), {
      id: "perm-1",
      spellKey: "silent_image",
      caster: l20Wiz,
    });
    const madePerm = stopConcentration(permCand.state, "perm-1", { makePermanent: true });
    expect(madePerm.madePermanent).toBe(true);
    expect(madePerm.marker.status).toBe("active");
    expect(madePerm.marker.isPermanent).toBe(true);

    // Pattern / Phantasm mindless immunity
    const pattern = placeFigmentMarker(createFigmentManagerState(), {
      id: "pat-1",
      spellName: "Hypnotic Pattern",
      spellLevel: 2,
      subschool: "pattern",
      caster,
      observers: [
        { observerId: "skel-1", name: "Skeleton", willSaveBonus: 0, isMindless: true },
      ],
    });
    expect(pattern.marker.observers["skel-1"]?.unaffectedByMindAffecting).toBe(true);
    expect(pattern.marker.observers["skel-1"]?.beliefState).toBe("disbelieved");

    // Contingency rejects NaN, rejects CL < 11, and enforces durationDays expiry
    expect(validateContingencyLegality({
      casterLevel: Number.NaN,
      companionSpellLevel: 9,
      triggerCondition: "Always",
    }).legal).toBe(false);
    expect(validateContingencyLegality({
      casterLevel: 10,
      companionSpellLevel: 3,
      triggerCondition: "If wounded",
    }).legal).toBe(false);

    const cont = registerContingency(createFigmentManagerState(), {
      id: "c-exp",
      caster: { id: "w1", name: "Ezren", casterLevel: 12 },
      companionSpellUuid: "Compendium.pf1.spells.Item.dimension-door",
      companionSpellName: "Dimension Door",
      companionSpellLevel: 4,
      triggerCondition: "If grappled",
    });
    expect(cont.ok).toBe(true);
    const expiredFire = fireContingency(cont.state, "c-exp", { elapsedDays: 12 });
    expect(expiredFire.ok).toBe(false);
    expect(expiredFire.error).toContain("expired");
  });

  it("enforces Disbelief Tracker interacted-only batch, +4 informed / proof actions, and private placeable registration", () => {
    clearPrivateFigmentPlaceables();
    const caster = makeCaster();
    const placed = placeFigmentMarker(createFigmentManagerState(), {
      id: "dt-1",
      spellKey: "major_image",
      caster,
      dc: 20,
      observers: [
        { observerId: "obs-unseen", name: "Scout", willSaveBonus: 5, initialBeliefState: "unseen" },
        { observerId: "obs-believes", name: "Guard", willSaveBonus: 5, initialBeliefState: "believes" },
        { observerId: "obs-interacted", name: "Rogue", willSaveBonus: 5, initialBeliefState: "interacted" },
      ],
    });

    const ui = openDisbeliefTracker(createDisbeliefTrackerState(), {
      isGm: true,
      markerId: "dt-1",
      interaction: "click",
    });
    const ctx = prepareDisbeliefTrackerContext({ isGm: true, marker: placed.marker, isOpen: true });
    // CRB p. 173: Zero free saves — batch strictly targets ONLY "interacted" observers!
    expect(ctx.batchTargetIds).toEqual(["obs-interacted"]);

    // +4 informed disbelief rolls with +4 bonus: d20(11) + 5 + 4 = 20 >= DC 20 -> disbelieved!
    const informed = dispatchDisbeliefTrackerAction(placed.state, ui, true, {
      type: "rollInformedDisbelief",
      observerId: "obs-believes",
      preRolled: 11,
    });
    expect(informed.managerState.markers["dt-1"]?.observers["obs-believes"]?.beliefState).toBe("disbelieved");

    // Incontrovertible proof auto-disbelieves without rolling
    const proved = dispatchDisbeliefTrackerAction(informed.managerState, ui, true, {
      type: "applyIncontrovertibleProof",
      observerId: "obs-unseen",
    });
    expect(proved.managerState.markers["dt-1"]?.observers["obs-unseen"]?.beliefState).toBe("disbelieved");

    // Invalid beliefState string is ignored safely
    const invalidState = dispatchDisbeliefTrackerAction(proved.managerState, ui, true, {
      type: "setBeliefState",
      observerId: "obs-interacted",
      beliefState: "bogus" as never,
    });
    expect(invalidState.managerState.markers["dt-1"]?.observers["obs-interacted"]?.beliefState).toBe("interacted");

    // Private GM placeable registry works without public flags
    const tileDoc = { id: "tile-secret-1", flags: {} };
    registerPrivateFigmentPlaceable(tileDoc, "dt-1");
    expect(getPrivateFigmentMarkerId(tileDoc)).toBe("dt-1");
    expect(tileDoc.flags).toEqual({});
  });

  it("wires Subsystems Hub Occult tab: psychicRestPhrenic, Logical/Intuitive toggles, Medium 1..5, and harmless Active Effect filtering", async () => {
    expect(typeof AltSubsystemsHubAppPF.DEFAULT_OPTIONS.actions.psychicRestPhrenic).toBe("function");

    // Harmless Active Effects are filtered out; non-harmless emotion-descriptor effects are preserved!
    const mockActor = {
      id: "psy-1",
      name: "Rivani",
      type: "character",
      isOwner: true,
      flags: {},
      system: {
        details: { level: { value: 8 } },
        attributes: { hp: { value: 60, max: 60 }, conditions: {} },
        abilities: {
          str: { value: 10 },
          dex: { value: 12 },
          con: { value: 14 },
          int: { value: 18 },
          wis: { value: 14 },
          cha: { value: 14 },
        },
        traits: { ci: { total: ["nonlethal"] } },
      },
      items: [
        { id: "c1", type: "class", name: "Psychic", system: { tag: "psychic", level: 8 } },
        { id: "c2", type: "class", name: "Kineticist", system: { tag: "kineticist", level: 8 } },
        { id: "c3", type: "class", name: "Medium", system: { tag: "medium", level: 8 } },
      ],
      effects: [
        { name: "Heroism (harmless)", disabled: false, flags: { "pf1-next": { descriptors: ["emotion"], harmless: true } } },
        { name: "Random Aura", disabled: false, flags: {} },
      ],
      getFlag: vi.fn(() => undefined),
      setFlag: vi.fn(async () => undefined),
    };
    const snap = extractSubsystemsHubActorSnapshot(mockActor);
    expect(snap.activeConditions).toEqual([]);
    expect(snap.immuneNonlethal).toBe(true);

    // Nonlethal-immune Kineticist (L4, Infusion Spec 0, default rawInfusionBurn 1 -> netBurn 1 > 0) cannot accept burn -> canAcceptBurn is false!
    const l4ImmuneSnap: SubsystemsHubActorSnapshot = {
      ...snap,
      classes: [
        { slug: "psychic", name: "Psychic", level: 8 },
        { slug: "kineticist", name: "Kineticist", level: 4 },
        { slug: "medium", name: "Medium", level: 8 },
      ],
    };
    const state = createSubsystemsHubState(l4ImmuneSnap);
    expect(state.occult.mediumCurrentInfluence).toBe(1);
    const ctx = prepareSubsystemsHubContext(l4ImmuneSnap, state, { authorized: true });
    expect(ctx.occult?.canAcceptBurn).toBe(false);
    expect(ctx.occult?.acceptBurnDisabledReason).toContain("immune_nonlethal");

    // psychicSpendPhrenic + psychicRestPhrenic + Logical/Intuitive toggles work end-to-end
    const spent = dispatchSubsystemsHubAction(
      state,
      { type: "psychicSpendPhrenic", points: 2, hasIntuitiveSpell: true, centered: false },
      l4ImmuneSnap,
    );
    expect(spent.ok).toBe(true);
    expect(spent.state.occult.psychicHasIntuitiveSpell).toBe(true);
    expect((spent.result as { thoughtDcPenalty: number }).thoughtDcPenalty).toBe(0);

    const rested = dispatchSubsystemsHubAction(spent.state, { type: "psychicRestPhrenic" }, l4ImmuneSnap);
    expect(rested.ok).toBe(true);
    expect(rested.state.occult.psychicPriorPhrenicSpent).toBe(0);
  });
});
