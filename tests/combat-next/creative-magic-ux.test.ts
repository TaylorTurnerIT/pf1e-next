import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform as lightningTransform } from "lightningcss";
import { describe, expect, it } from "vitest";

import {
  BELIEVED_OPACITY,
  DISBELIEVED_OPACITY,
  FigmentManager,
  ILLUSION_MARKER_SPELLS,
  advanceCreativeMagicRound,
  buildConcealSpellCardPayload,
  canUseShadowGambit,
  computeContingencyMaxSpellLevel,
  createFigmentManagerState,
  dismissFigmentMarker,
  evaluateObserverSight,
  fireContingency,
  generateConcentrationPromptsOnDamage,
  getObserverOpacity,
  getUserCanvasOpacity,
  maintainConcentration,
  placeFigmentMarker,
  registerContingency,
  resolveConcealSpellCheck,
  resolveMarkerInjuryConcentration,
  resolveObserverDisbelief,
  resolveShadowGambit,
  stopConcentration,
  triggerProgrammedImage,
  type CreativeCasterProfile,
} from "../../module/combat-next/figment-manager";
import { createSequenceRng } from "../../module/combat-next/spell-resolver";
import {
  effectiveRealityFraction,
  evaluateShadowCast,
} from "../../module/engine/shadow-disbelief";
import {
  DISBELIEF_TRACKER_APP_CONFIG,
  DISBELIEF_TRACKER_TEMPLATE,
  closeDisbeliefTracker,
  createDisbeliefTrackerState,
  dispatchDisbeliefTrackerAction,
  openDisbeliefTracker,
  prepareCasterCreativeHudContext,
  prepareDisbeliefTrackerContext,
} from "../../module/ux-next/apps/disbelief-tracker";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

function createGnomeIllusionist(
  overrides: Partial<CreativeCasterProfile> = {},
): CreativeCasterProfile {
  return {
    id: "actor-gnome-illusionist",
    name: "Fimble Glimmergleam",
    userId: "user-player-gnome",
    race: "Gnome",
    casterLevel: 12,
    wizardLevel: 12,
    castingAbilityMod: 6,
    feats: [
      "Spell Focus (Illusion)",
      "Effortless Trickery",
      "Shadow Gambit",
      "Fleeting Spell",
      "Conceal Spell",
      "Solid Shadows",
    ],
    classFeatures: ["Extended Illusions"],
    bluffBonus: 14,
    sleightOfHandBonus: 12,
    concentrationBonus: 2,
    ...overrides,
  };
}

describe("P2-4: Tier-C Creative Magic & Illusion State Machine", () => {
  it("supports all 7 core illusion spells with exact RAW subschools, concentration, and base durations", () => {
    const caster = createGnomeIllusionist({
      wizardLevel: 0,
      feats: [],
      classFeatures: [],
      casterLevel: 10,
    });

    const expected: ReadonlyArray<{
      readonly key: keyof typeof ILLUSION_MARKER_SPELLS;
      readonly subschool: "figment" | "glamer";
      readonly requiresConcentration: boolean;
      readonly lingerRounds: number;
      readonly baseDurationRounds: number | null;
    }> = [
      { key: "silent_image", subschool: "figment", requiresConcentration: true, lingerRounds: 0, baseDurationRounds: null },
      { key: "minor_image", subschool: "figment", requiresConcentration: true, lingerRounds: 2, baseDurationRounds: null },
      { key: "major_image", subschool: "figment", requiresConcentration: true, lingerRounds: 3, baseDurationRounds: null },
      { key: "hallucinatory_terrain", subschool: "glamer", requiresConcentration: false, lingerRounds: 0, baseDurationRounds: 12000 },
      { key: "mirage_arcana", subschool: "glamer", requiresConcentration: true, lingerRounds: 6000, baseDurationRounds: 6000 },
      { key: "programmed_image", subschool: "figment", requiresConcentration: false, lingerRounds: 0, baseDurationRounds: 10 },
      { key: "persistent_image", subschool: "figment", requiresConcentration: false, lingerRounds: 0, baseDurationRounds: 100 },
    ];

    let state = createFigmentManagerState();
    for (const item of expected) {
      const placed = placeFigmentMarker(state, { spellKey: item.key, caster });
      state = placed.state;
      expect(placed.marker.subschool).toBe(item.subschool);
      expect(placed.marker.requiresConcentration).toBe(item.requiresConcentration);
      expect(placed.marker.lingerRounds).toBe(item.lingerRounds);
      expect(placed.marker.baseDurationRounds).toBe(item.baseDurationRounds);
      expect(placed.marker.actionCost).toBe("standard");
    }
    // Programmed Image stays permanent while awaiting trigger, rejects Fleeting Spell (UI p. 150),
    // and counts down 1 round/level once triggered!
    const fleetingProg = placeFigmentMarker(createFigmentManagerState(), {
      id: "prog-fleeting",
      spellKey: "programmed_image",
      caster: createGnomeIllusionist({ casterLevel: 2, feats: ["Fleeting Spell"], classFeatures: [] }),
      isFleeting: true,
    });
    expect(fleetingProg.blocked).toBe(true);
    expect(fleetingProg.blockedReason).toContain("fleeting_spell_ineligible_permanent");

    const prog = placeFigmentMarker(createFigmentManagerState(), {
      id: "prog-1",
      spellKey: "programmed_image",
      caster: createGnomeIllusionist({ casterLevel: 1, feats: [], classFeatures: [] }),
    });
    expect(prog.marker.awaitingTrigger).toBe(true);
    expect(prog.marker.effectiveDurationRounds).toBe(1);
    const stillArmed = advanceCreativeMagicRound(prog.state);
    expect(stillArmed.state.markers["prog-1"]?.status).toBe("active");
    expect(stillArmed.state.markers["prog-1"]?.remainingDurationRounds).toBe(1);

    const triggered = triggerProgrammedImage(stillArmed.state, "prog-1");
    expect(triggered.triggered).toBe(true);
    expect(triggered.marker.awaitingTrigger).toBe(false);
    const expiredProg = advanceCreativeMagicRound(triggered.state);
    expect(expiredProg.expiredMarkerIds).toContain("prog-1");
  });

  it("handles Gnome Illusionist Effortless Trickery (Swift maintain), Extended Illusions linger, and RE-010 10+damage+SL injury prompts", () => {
    const gnome = createGnomeIllusionist({ wizardLevel: 8, casterLevel: 8 });
    const manager = new FigmentManager();

    // 1. First concentration illusion uses Effortless Trickery -> Swift action + Extended Illusions (+floor(8/2) = +4)
    const placedSilent = manager.placeMarker({
      id: "marker-silent-1",
      spellKey: "silent_image",
      caster: gnome,
      linkedEffectIds: ["effect-silent-aura"],
    });
    expect(placedSilent.marker.actionCost).toBe("swift");
    expect(placedSilent.marker.usesEffortlessTrickery).toBe(true);
    expect(placedSilent.marker.extendedIllusionsBonusRounds).toBe(4);
    expect(placedSilent.marker.lingerRounds).toBe(4);

    // 2. Second concurrent concentration illusion cannot reuse the single Effortless Trickery swift slot -> Standard
    const placedMajor = manager.placeMarker({
      id: "marker-major-2",
      spellKey: "major_image",
      caster: gnome,
      linkedEffectIds: ["effect-major-visual"],
    });
    expect(placedMajor.marker.actionCost).toBe("standard");
    expect(placedMajor.marker.usesEffortlessTrickery).toBe(false);
    // Major Image base 3 + Extended Illusions 4 = 7 linger rounds
    expect(placedMajor.marker.lingerRounds).toBe(7);

    // 3. Duplicate maintain in the same round is rejected; advancing to Round 2 resets maintainedThisRound -> Maintain Swift succeeds!
    expect(manager.maintain("marker-silent-1").maintained).toBe(false);
    manager.advanceRound();
    const maint = manager.maintain("marker-silent-1");
    expect(maint.maintained).toBe(true);
    expect(maint.actionCost).toBe("swift");
    expect(maint.usesEffortlessTrickery).toBe(true);

    // 4. Caster takes 14 damage -> automatic exact PF1e 10 + damage + SL Concentration prompts (RE-010 fixed!)
    const prompts = manager.onCasterDamage(gnome.id, 14);
    expect(prompts).toHaveLength(2);
    const silentPrompt = prompts.find((p) => p.markerId === "marker-silent-1")!;
    const majorPrompt = prompts.find((p) => p.markerId === "marker-major-2")!;
    // Silent Image (SL 1): 10 + 14 + 1 = 25 (NOT 30!)
    expect(silentPrompt.dc).toBe(25);
    expect(silentPrompt.formula).toBe("10 + damage + SL");
    expect(silentPrompt.enricherCommand).toBe("@Check[concentration;dc=25;spellLevel=1]");
    // Major Image (SL 3): 10 + 14 + 3 = 27 (NOT 32!)
    expect(majorPrompt.dc).toBe(27);
    expect(majorPrompt.enricherCommand).toBe("@Check[concentration;dc=27;spellLevel=3]");

    // 5. Failing Concentration on Silent Image breaks concentration and enters Extended Illusions linger (4 rounds)
    // Caster bonus: CL 8 + Int 6 + bonus 2 = +16; d20(5) -> 21 < DC 25 -> fail
    const failedConc = resolveMarkerInjuryConcentration(manager.state, {
      markerId: "marker-silent-1",
      caster: gnome,
      damageTaken: 14,
      preRolled: 5,
    });
    expect(failedConc.check.passed).toBe(false);
    expect(failedConc.concentrationBroken).toBe(true);
    expect(failedConc.enteredLinger).toBe(true);
    expect(failedConc.marker.status).toBe("lingering");
    expect(failedConc.marker.concentrationActive).toBe(false);
    expect(failedConc.marker.lingerRemainingRounds).toBe(4);

    // 6. Lingering illusion does NOT generate injury Concentration prompts on subsequent damage
    const promptsAfterBreak = generateConcentrationPromptsOnDamage(failedConc.state, gnome.id, 10);
    expect(promptsAfterBreak.map((p) => p.markerId)).toEqual(["marker-major-2"]);

    // 7. Advancing 4 rounds expires Silent Image cleanly and returns linked effects
    let s = failedConc.state;
    for (let i = 0; i < 3; i += 1) {
      const adv = advanceCreativeMagicRound(s);
      s = adv.state;
      expect(s.markers["marker-silent-1"]?.status).toBe("lingering");
      expect(s.markers["marker-silent-1"]?.lingerRemainingRounds).toBe(3 - i);
    }
    const finalAdv = advanceCreativeMagicRound(s);
    expect(finalAdv.expiredMarkerIds).toContain("marker-silent-1");
    expect(finalAdv.removedEffectIds).toContain("effect-silent-aura");
    expect(finalAdv.state.markers["marker-silent-1"]?.status).toBe("expired");

    // 8. Extended Illusions fallback (+1 minimum per CRB p. 81) when wizardLevel is omitted
    const noWizLevelCaster = createGnomeIllusionist({
      wizardLevel: undefined,
      hasExtendedIllusions: true,
    });
    const fallbackPlaced = placeFigmentMarker(createFigmentManagerState(), {
      spellKey: "silent_image",
      caster: noWizLevelCaster,
    });
    expect(fallbackPlaced.marker.extendedIllusionsBonusRounds).toBe(1);
    expect(fallbackPlaced.marker.lingerRounds).toBe(1);
  });

  it("enforces Fleeting Spell 50% duration, Swift dismiss without linger, and atomic linked-effect removal", () => {
    const gnome = createGnomeIllusionist({ wizardLevel: 10, casterLevel: 10 });
    let state = createFigmentManagerState();

    // Persistent Image (1 min/CL = 100 rounds) with Fleeting Spell -> 50% = 50 rounds, +0 slot level
    const placedPersistent = placeFigmentMarker(state, {
      id: "fleeting-persistent",
      spellKey: "persistent_image",
      caster: gnome,
      isFleeting: true,
      linkedEffectIds: ["eff-1", "eff-2"],
    });
    state = placedPersistent.state;
    expect(placedPersistent.metamagicWarnings).toEqual([]);
    expect(placedPersistent.marker.isFleeting).toBe(true);
    expect(placedPersistent.marker.canSwiftDismiss).toBe(true);
    expect(placedPersistent.marker.dismissActionCost).toBe("swift");
    expect(placedPersistent.marker.effectiveSlotLevel).toBe(5); // Fleeting Spell is +0
    expect(placedPersistent.marker.baseDurationRounds).toBe(100);
    expect(placedPersistent.marker.effectiveDurationRounds).toBe(50);
    expect(placedPersistent.marker.durationHalvedByFleeting).toBe(true);

    // Major Image (concentration + 3 base linger + 5 Extended Illusions) with Fleeting Spell:
    // Base linger 3 -> halved to 1 (+5 Extended = 6 if concentration merely stops),
    // BUT 1-click Swift Dismiss triggers 0 linger and removes all linked effects!
    const placedMajor = placeFigmentMarker(state, {
      id: "fleeting-major",
      spellKey: "major_image",
      caster: gnome,
      isFleeting: true,
      linkedEffectIds: ["eff-major-1", "eff-major-2"],
    });
    state = placedMajor.state;
    expect(placedMajor.marker.lingerRounds).toBe(6);

    const dismissed = dismissFigmentMarker(state, "fleeting-major", { swift: true });
    expect(dismissed.ok).toBe(true);
    expect(dismissed.actionCostUsed).toBe("swift");
    expect(dismissed.lingerTriggered).toBe(false);
    expect(dismissed.lingerRemainingRounds).toBe(0);
    expect(dismissed.removedMarkerId).toBe("fleeting-major");
    expect(dismissed.removedEffectIds).toEqual(["eff-major-1", "eff-major-2"]);
    expect(dismissed.marker?.status).toBe("dismissed");
    expect(dismissed.marker?.concentrationActive).toBe(false);

    // Non-fleeting marker rejects Swift dismiss
    const normalPlaced = placeFigmentMarker(dismissed.state, {
      id: "normal-silent",
      spellKey: "silent_image",
      caster: gnome,
      isFleeting: false,
    });
    const badSwift = dismissFigmentMarker(normalPlaced.state, "normal-silent", { swift: true });
    expect(badSwift.ok).toBe(false);
    expect(badSwift.error).toContain("Fleeting Spell");

    // Normal dismiss also never triggers linger (even with Extended Illusions active)
    const normalDismiss = dismissFigmentMarker(normalPlaced.state, "normal-silent");
    expect(normalDismiss.ok).toBe(true);
    expect(normalDismiss.lingerRemainingRounds).toBe(0);
    expect(normalDismiss.marker?.status).toBe("dismissed");
  });

  it("resolves Shadow Gambit snap attacks (1d6 x SL, half damage on disbelief, 7 damage types, touch/Fort/Ref delivery, atomic consumption)", () => {
    const gnome = createGnomeIllusionist({ casterLevel: 10, castingAbilityMod: 6 });
    const otherCaster = createGnomeIllusionist({ id: "actor-other", feats: [] });
    let state = createFigmentManagerState();

    // Place Major Image (SL 3 figment, DC = 10 + 3 + 6 = 19)
    const fig1 = placeFigmentMarker(state, {
      id: "fig-major-1",
      spellKey: "major_image",
      caster: gnome,
      linkedEffectIds: ["eff-fig-1"],
    });
    state = fig1.state;

    // Place Hallucinatory Terrain (glamer — NOT eligible for Shadow Gambit!)
    const glamer = placeFigmentMarker(state, {
      id: "glamer-terrain",
      spellKey: "hallucinatory_terrain",
      caster: gnome,
    });
    state = glamer.state;

    expect(canUseShadowGambit(otherCaster, fig1.marker).eligible).toBe(false);
    expect(canUseShadowGambit(gnome, glamer.marker).eligible).toBe(false);
    expect(canUseShadowGambit(gnome, fig1.marker).eligible).toBe(true);

    const blockedGlamer = resolveShadowGambit(state, {
      markerId: "glamer-terrain",
      caster: gnome,
      energyType: "fire",
      target: { id: "orc-1", name: "Orc", willSaveBonus: 2 },
    });
    expect(blockedGlamer.ok).toBe(false);
    expect(blockedGlamer.figmentConsumed).toBe(false);

    // Case A: Target FAILS Will disbelief (d20(8)+2=10 < 19) AND fails Ref save (d20(4)+2=6 < 19) -> 3d6 acid (15) - ER 5 = 10 HP!
    const hitSnap = resolveShadowGambit(state, {
      markerId: "fig-major-1",
      caster: gnome,
      energyType: "acid",
      delivery: "ref-half",
      target: {
        id: "orc-1",
        name: "Orc Brute",
        willSaveBonus: 2,
        refSaveBonus: 2,
        defenses: {
          energyResistance: [{ energyType: "acid", value: 5, sourceLabel: "Resist Acid 5" }],
        },
      },
      // 3d6 = [4, 5, 6] (raw 15), Will d20 = 8, Ref d20 = 4
      rng: createSequenceRng([4, 5, 6, 8, 4]),
    });
    expect(hitSnap.ok).toBe(true);
    expect(hitSnap.diceFormula).toBe("3d6");
    expect(hitSnap.rolledDice).toEqual([4, 5, 6]);
    expect(hitSnap.rawDamage).toBe(15);
    expect(hitSnap.disbelieved).toBe(false);
    expect(hitSnap.finalHpDamage).toBe(10);
    expect(hitSnap.figmentConsumed).toBe(true);
    expect(hitSnap.removedMarkerId).toBe("fig-major-1");
    expect(hitSnap.removedEffectIds).toEqual(["eff-fig-1"]);
    expect(hitSnap.state.markers["fig-major-1"]?.status).toBe("consumed-shadow-gambit");

    // Cannot fire Shadow Gambit twice on the consumed figment
    const doubleSnap = resolveShadowGambit(hitSnap.state, {
      markerId: "fig-major-1",
      caster: gnome,
      energyType: "fire",
      target: { id: "orc-1", name: "Orc Brute", willSaveBonus: 2 },
    });
    expect(doubleSnap.ok).toBe(false);

    // Case B: Target PASSES Will disbelief (d20(15)+6=21 >= 19) & fails Fort save (d20(3)+4=7 < 19) -> HALF damage (floor(18/2) = 9, NOT 0)!
    const fig2 = placeFigmentMarker(hitSnap.state, {
      id: "fig-major-2",
      spellKey: "major_image",
      caster: gnome,
    });
    const disbelievedSnap = resolveShadowGambit(fig2.state, {
      markerId: "fig-major-2",
      caster: gnome,
      damageType: "bludgeoning",
      delivery: "fort-half",
      target: { id: "cleric-1", name: "Enemy Cleric", willSaveBonus: 6, fortSaveBonus: 4 },
      rng: createSequenceRng([6, 6, 6, 15, 3]),
    });
    expect(disbelievedSnap.ok).toBe(true);
    expect(disbelievedSnap.rawDamage).toBe(18);
    expect(disbelievedSnap.disbelieved).toBe(true);
    expect(disbelievedSnap.damageAfterDisbelief).toBe(9);
    expect(disbelievedSnap.finalHpDamage).toBe(9);
    expect(disbelievedSnap.figmentConsumed).toBe(true);
    expect(disbelievedSnap.state.markers["fig-major-2"]?.status).toBe("consumed-shadow-gambit");

    // Case C: Target who ALREADY disbelieved takes HALF damage (5) on melee touch hit without rolling a new Will save!
    const fig3 = placeFigmentMarker(disbelievedSnap.state, {
      id: "fig-minor-3",
      spellKey: "minor_image",
      caster: gnome,
      observers: [
        {
          observerId: "monk-1",
          name: "Disbelieving Monk",
          willSaveBonus: 12,
          initialBeliefState: "disbelieved",
        },
      ],
    });
    const alreadyDisbelievedSnap = resolveShadowGambit(fig3.state, {
      markerId: "fig-minor-3",
      caster: gnome,
      energyType: "cold",
      delivery: "melee-touch",
      meleeTouchAttackBonus: 6,
      target: { id: "monk-1", name: "Disbelieving Monk", willSaveBonus: 12, touchAc: 15 },
      rng: createSequenceRng([5, 5, 12]), // 2d6=10 -> disbelieved half=5, melee touch 12+6=18 >= 15 hit!
    });
    expect(alreadyDisbelievedSnap.ok).toBe(true);
    expect(alreadyDisbelievedSnap.alreadyDisbelieved).toBe(true);
    expect(alreadyDisbelievedSnap.willSave).toBeNull();
    expect(alreadyDisbelievedSnap.touchAttack?.hit).toBe(true);
    expect(alreadyDisbelievedSnap.finalHpDamage).toBe(5);
    expect(alreadyDisbelievedSnap.figmentConsumed).toBe(true);
  });

  it("enforces per-observer canvas opacity (0.3 ONLY for disbelieving observer, 1.0 for believing ally)", () => {
    const caster = createGnomeIllusionist({ casterLevel: 9, castingAbilityMod: 5 });
    const placed = placeFigmentMarker(createFigmentManagerState(), {
      id: "wall-figment",
      spellKey: "major_image",
      caster,
      dc: 18,
      observers: [
        {
          observerId: "pc-rogue",
          name: "Merisiel",
          ownerUserId: "user-rogue",
          willSaveBonus: 6,
          initialBeliefState: "believes",
        },
        {
          observerId: "pc-fighter",
          name: "Valeros",
          ownerUserId: "user-fighter",
          willSaveBonus: 2,
          initialBeliefState: "believes",
        },
        {
          observerId: "pc-ranger",
          name: "Harsk",
          ownerUserId: "user-ranger",
          willSaveBonus: 5,
          initialBeliefState: "unseen",
        },
      ],
    });

    // Everyone initially sees solid 1.0 opacity
    expect(getObserverOpacity(placed.marker, "pc-rogue")).toBe(BELIEVED_OPACITY);
    expect(getObserverOpacity(placed.marker, "pc-fighter")).toBe(BELIEVED_OPACITY);
    expect(getObserverOpacity(placed.marker, "pc-ranger")).toBe(BELIEVED_OPACITY);

    // Merisiel interacts and PASSES Will disbelief (14 + 6 = 20 >= DC 18) -> 0.3 ghosted!
    const rogueRes = resolveObserverDisbelief(placed.state, "wall-figment", "pc-rogue", {
      preRolled: 14,
    });
    expect(rogueRes.disbelieved).toBe(true);
    expect(rogueRes.observer.beliefState).toBe("disbelieved");
    expect(rogueRes.opacity).toBe(DISBELIEVED_OPACITY);

    // Valeros interacts and FAILS Will disbelief (5 + 2 = 7 < DC 18) -> stays solid 1.0!
    const fighterRes = resolveObserverDisbelief(rogueRes.state, "wall-figment", "pc-fighter", {
      preRolled: 5,
    });
    expect(fighterRes.disbelieved).toBe(false);
    expect(fighterRes.observer.beliefState).toBe("interacted");
    expect(fighterRes.opacity).toBe(BELIEVED_OPACITY);

    const marker = fighterRes.marker;
    // Per-observer opacity checks
    expect(getObserverOpacity(marker, "pc-rogue")).toBe(0.3);
    expect(getObserverOpacity(marker, "pc-fighter")).toBe(1.0);
    expect(getObserverOpacity(marker, "pc-ranger")).toBe(1.0);

    // Per-user canvas opacity checks
    expect(getUserCanvasOpacity(marker, "user-rogue")).toBe(0.3);
    expect(getUserCanvasOpacity(marker, "user-fighter")).toBe(1.0);
    expect(getUserCanvasOpacity(marker, "user-ranger")).toBe(1.0);
    expect(getUserCanvasOpacity(marker, "user-gm", { isGm: true })).toBe(1.0);

    // Informed-by-disbeliever (+4 bonus per CRB p. 173): Valeros rolls 12 + 2 + 4 = 18 >= DC 18 -> now disbelieves!
    const informedRes = resolveObserverDisbelief(fighterRes.state, "wall-figment", "pc-fighter", {
      informedByDisbeliever: true,
      preRolled: 12,
    });
    expect(informedRes.disbelieved).toBe(true);
    expect(informedRes.willRoll?.total).toBe(18);
    expect(getUserCanvasOpacity(informedRes.marker, "user-fighter")).toBe(0.3);
  });

  it("wires True Seeing vs Mind Blank and Solid Shadows directly to module/engine/shadow-disbelief.ts", () => {
    const caster = createGnomeIllusionist({ casterLevel: 15, castingAbilityMod: 7 });

    // 1. Unprotected Shadow Evocation + Solid Shadows (20% + 20% = 40% reality)
    const unprotected = placeFigmentMarker(createFigmentManagerState(), {
      id: "shadow-evoc-open",
      spellName: "Shadow Evocation",
      spellLevel: 5,
      subschool: "shadow",
      caster,
      mindBlankProtected: false,
      shadowMagic: {
        spellKey: "shadow_evocation",
        solidShadows: true,
        casterStatMod: 7,
        spellFocusBonus: 2,
      },
      observers: [
        {
          observerId: "angel-near",
          name: "Solar (Near)",
          ownerUserId: "user-gm",
          willSaveBonus: 14,
          hasTrueSeeing: true,
          distanceFt: 60,
          initialBeliefState: "believes",
        },
        {
          observerId: "angel-far",
          name: "Solar (Out of 120ft Range)",
          ownerUserId: "user-gm",
          willSaveBonus: 14,
          hasTrueSeeing: true,
          distanceFt: 150,
          initialBeliefState: "believes",
        },
      ],
    });

    // Near True Seeing observer automatically pierces unprotected illusion -> 0.3 opacity, 40% Solid Shadows reality!
    const nearObs = unprotected.marker.observers["angel-near"]!;
    expect(nearObs.trueSeeingPierced).toBe(true);
    expect(nearObs.trueSeeingBlockedByMindBlank).toBe(false);
    expect(nearObs.beliefState).toBe("disbelieved");
    expect(nearObs.opacity).toBe(0.3);
    expect(nearObs.realityMultiplier).toBeCloseTo(effectiveRealityFraction("shadow_evocation", true), 9);
    expect(nearObs.realityPercent).toBe(40);

    // Out-of-range (>120 ft) True Seeing observer does NOT auto-pierce!
    const farObs = unprotected.marker.observers["angel-far"]!;
    expect(farObs.trueSeeingPierced).toBe(false);
    expect(farObs.beliefState).toBe("believes");
    expect(farObs.opacity).toBe(1.0);
    expect(farObs.realityPercent).toBe(100);

    // 2. Mind Blank-protected Shadow Conjuration + Solid Shadows (20% + 20% = 40% reality)
    const warded = placeFigmentMarker(createFigmentManagerState(), {
      id: "shadow-conj-mindblank",
      spellName: "Shadow Conjuration",
      spellLevel: 4,
      subschool: "shadow",
      caster,
      mindBlankProtected: true,
      shadowMagic: {
        spellKey: "shadow_conjuration",
        solidShadows: true,
        casterStatMod: 7,
        spellFocusBonus: 2, // DC = 10 + 4 + 7 + 2 = 23
      },
      observers: [
        {
          observerId: "inquisitor-ts",
          name: "Trueseeing Inquisitor",
          ownerUserId: "user-inq",
          willSaveBonus: 11,
          hasTrueSeeing: true,
          distanceFt: 40,
          initialBeliefState: "believes",
        },
      ],
    });

    // Mind Blank foils True Seeing! Observer does NOT auto-disbelieve!
    const sight = evaluateObserverSight(warded.marker, "inquisitor-ts");
    expect(sight.trueSeeingPierces).toBe(false);
    expect(sight.trueSeeingBlockedByMindBlank).toBe(true);
    expect(sight.shadowEffectiveReality).toBeCloseTo(0.4, 9);
    expect(warded.marker.observers["inquisitor-ts"]?.beliefState).toBe("believes");
    expect(warded.marker.observers["inquisitor-ts"]?.opacity).toBe(1.0);

    // Observer interacts and FAILS normal Will save (d20(5) + 11 = 16 < DC 23) -> 100% reality, solid 1.0!
    const failedVsMindBlank = resolveObserverDisbelief(
      warded.state,
      "shadow-conj-mindblank",
      "inquisitor-ts",
      { preRolled: 5 },
    );
    expect(failedVsMindBlank.method).toBe("will-save");
    expect(failedVsMindBlank.trueSeeingBlockedByMindBlank).toBe(true);
    expect(failedVsMindBlank.disbelieved).toBe(false);
    expect(failedVsMindBlank.opacity).toBe(1.0);
    expect(failedVsMindBlank.realityMultiplier).toBe(1.0);
    expect(failedVsMindBlank.realityPercent).toBe(100);

    // Observer later PASSES Will save (d20(15) + 11 = 26 >= DC 23) -> 40% Solid Shadows reality & 0.3 ghosted!
    const passedVsMindBlank = resolveObserverDisbelief(
      warded.state,
      "shadow-conj-mindblank",
      "inquisitor-ts",
      { preRolled: 15 },
    );
    const engineRef = evaluateShadowCast({
      spellKey: "shadow_conjuration",
      targetWillMod: 11,
      solidShadows: true,
      dcOverride: 23,
    });
    expect(passedVsMindBlank.disbelieved).toBe(true);
    expect(passedVsMindBlank.opacity).toBe(0.3);
    expect(passedVsMindBlank.realityMultiplier).toBeCloseTo(engineRef.effectiveReality, 9);
    expect(passedVsMindBlank.realityPercent).toBe(40);
    expect(passedVsMindBlank.shadowAnalytics?.expectedMultiplier).toBeCloseTo(
      engineRef.expectedMultiplier,
      9,
    );

    // 3. Shades (80%) + Solid Shadows (+20%, legally reduced via Magical Lineage -1) caps cleanly at 100%
    const shades = placeFigmentMarker(createFigmentManagerState(), {
      id: "shades-solid",
      spellName: "Shades",
      spellLevel: 9,
      subschool: "shadow",
      caster,
      shadowMagic: {
        spellKey: "shades",
        solidShadows: true,
        metamagicReducer: 1,
        casterStatMod: 7,
      },
      observers: [
        {
          observerId: "ts-watcher",
          name: "True Seeing Watcher",
          willSaveBonus: 15,
          hasTrueSeeing: true,
          distanceFt: 30,
        },
      ],
    });
    expect(shades.marker.observers["ts-watcher"]?.beliefState).toBe("disbelieved");
    expect(shades.marker.observers["ts-watcher"]?.realityMultiplier).toBe(1.0);
    expect(shades.marker.observers["ts-watcher"]?.realityPercent).toBe(100);

    // 4. Unseen True Seeing observer pierces immediately upon viewing unprotected illusion without consuming RNG
    const unseenTs = placeFigmentMarker(createFigmentManagerState(), {
      id: "unseen-ts-marker",
      spellKey: "major_image",
      caster,
      observers: [
        {
          observerId: "ts-late",
          name: "Late True Seeing Scout",
          willSaveBonus: 3,
          hasTrueSeeing: true,
          distanceFt: 50,
          initialBeliefState: "unseen",
        },
      ],
    });
    expect(unseenTs.marker.observers["ts-late"]?.beliefState).toBe("unseen");
    expect(unseenTs.marker.observers["ts-late"]?.opacity).toBe(1.0);
    const piercedLate = resolveObserverDisbelief(unseenTs.state, "unseen-ts-marker", "ts-late", {
      rng: createSequenceRng([]), // empty RNG proves no d20 was consumed
    });
    expect(piercedLate.method).toBe("true-seeing");
    expect(piercedLate.disbelieved).toBe(true);
    expect(piercedLate.opacity).toBe(0.3);
  });

  it("resolves Conceal Spell (static DCs, casting-time slowdown, best-skill + SL) and Cunning Caster (Bluff vs Perception) secretly without leaking to non-GM", () => {
    // Conceal Spell (UI p. 80):
    // Static main DC = 15 + max(bluffRanks=10, disguiseRanks=8) + chaMod(4) = 29
    // Static somatic DC = 15 + sleightOfHandRanks(8) + dexMod(4) = 27
    // Guard 1 (best=Per 9, +SL 3): d20(8) + 9 + 3 = 20 (< 27, < 29) -> Undetected
    // Court Archmage (best=SC 14, +SL 3): d20(15) + 14 + 3 = 32 (>= 29 & >= 27, SC 29 >= 18) -> Detected & Identified!
    const conceal = resolveConcealSpellCheck({
      variant: "conceal-spell",
      spellName: "Major Image",
      spellLevel: 3,
      baseCastingTime: "standard",
      caster: {
        id: "actor-gnome",
        name: "Fimble",
        bluffBonus: 14,
        sleightOfHandBonus: 12,
        bluffRanks: 10,
        disguiseRanks: 8,
        chaMod: 4,
        sleightOfHandRanks: 8,
        dexMod: 4,
      },
      observers: [
        {
          observerId: "npc-guard",
          name: "Palace Guard",
          perceptionBonus: 9,
          senseMotiveBonus: 7,
          spellcraftBonus: null,
        },
        {
          observerId: "npc-court-wizard",
          name: "Court Archmage",
          perceptionBonus: 10,
          senseMotiveBonus: 8,
          spellcraftBonus: 14,
        },
      ],
      rng: createSequenceRng([8, 15]), // 1 roll per observer (zero caster d20 rolls!)
    });

    expect(conceal.gmOnly).toBe(true);
    expect(conceal.whisperToGmOnly).toBe(true);
    expect(conceal.effectiveCastingTime).toBe("full-round");
    expect(conceal.castingTimeSlowed).toBe(true);
    expect(conceal.concealStaticDc).toBe(29);
    expect(conceal.somaticStaticDc).toBe(27);
    expect(conceal.secretCasterRolls.bluff.total).toBe(29);
    expect(conceal.secretCasterRolls.sleightOfHand?.total).toBe(27);
    expect(conceal.anyObserverDetected).toBe(true);

    const guard = conceal.observers[0]!;
    expect(guard.detectedCasting).toBe(false);
    expect(guard.spellcraft).toBeNull();

    const archmage = conceal.observers[1]!;
    expect(archmage.bestCheck?.skill).toBe("spellcraft");
    expect(archmage.bestCheck?.spellLevelBonus).toBe(3);
    expect(archmage.bestCheck?.total).toBe(32);
    expect(archmage.spellcraft?.identifiedSpell).toBe(true);
    expect(archmage.detectedCasting).toBe(true);
    expect(archmage.identifiedSpell).toBe(true);

    // GM payload sees full secret rolls and observer details
    const gmPayload = buildConcealSpellCardPayload(conceal, { viewer: "gm" });
    expect(gmPayload.visible).toBe(true);
    expect(gmPayload.casterRolls?.bluff.total).toBe(29);
    expect(gmPayload.casterRolls?.sleightOfHand?.total).toBe(27);
    expect(gmPayload.observers).toHaveLength(2);

    // Non-GM / player payload NEVER leaks secret caster rolls, spell identity, or NPC opposed rolls!
    const playerPayload = buildConcealSpellCardPayload(conceal, { viewer: "player" });
    expect(playerPayload.visible).toBe(false);
    expect(playerPayload.spellName).toBeNull();
    expect(playerPayload.casterName).toBeNull();
    expect(playerPayload.casterRolls).toBeNull();
    expect(playerPayload.observers).toEqual([]);
    expect(playerPayload.anyObserverDetected).toBeNull();
    const serializedPlayer = JSON.stringify(playerPayload);
    expect(serializedPlayer).not.toContain("29");
    expect(serializedPlayer).not.toContain("27");
    expect(serializedPlayer).not.toContain("Major Image");
    expect(serializedPlayer).not.toContain("Court Archmage");

    // Cunning Caster variant: Bluff (-4 component penalty) opposed strictly by Perception (no Sleight/Sense Motive/Spellcraft!)
    const cunning = resolveConcealSpellCheck({
      variant: "cunning-caster",
      spellName: "Suggestion",
      spellLevel: 3,
      baseCastingTime: "standard",
      caster: {
        id: "actor-bard",
        name: "Lem",
        bluffBonus: 18,
        cunningCasterPenalty: -4,
      },
      observers: [
        { observerId: "npc-noble", name: "Lord", perceptionBonus: 6, senseMotiveBonus: 10, spellcraftBonus: 8 },
      ],
      rollObserversImmediately: false,
      preRolledCaster: { bluff: 10 },
    });
    expect(cunning.castingTimeSlowed).toBe(false);
    expect(cunning.secretCasterRolls.bluff.total).toBe(24); // 10 + 18 - 4
    expect(cunning.secretCasterRolls.sleightOfHand).toBeNull();
    expect(cunning.observers[0]?.rolled).toBe(false);
    expect(cunning.observers[0]?.pendingCheckButtons.map((b) => b.skill)).toEqual([
      "perception",
    ]);
  });

  it("enforces Contingency max companion spell level min(6, floor(CL/3)), max 1 active, and slot-free firing", () => {
    expect(computeContingencyMaxSpellLevel(11)).toBe(3);
    expect(computeContingencyMaxSpellLevel(12)).toBe(4);
    expect(computeContingencyMaxSpellLevel(15)).toBe(5);
    expect(computeContingencyMaxSpellLevel(18)).toBe(6);
    expect(computeContingencyMaxSpellLevel(20)).toBe(6);
    expect(computeContingencyMaxSpellLevel(24)).toBe(6);

    const state0 = createFigmentManagerState();

    // CL 11 trying to store 4th-level Dimension Door -> ILLEGAL (cap = 3)
    const cl11Attempt = registerContingency(state0, {
      caster: { id: "wiz-1", name: "Ezren", casterLevel: 11 },
      companionSpellUuid: "Compendium.pf1.spells.Item.dimension-door",
      companionSpellName: "Dimension Door",
      companionSpellLevel: 4,
      triggerCondition: "If grappled or reduced below 20 HP",
    });
    expect(cl11Attempt.ok).toBe(false);
    expect(cl11Attempt.maxAllowedSpellLevel).toBe(3);
    expect(cl11Attempt.violations[0]).toContain("exceeds Contingency cap of 3");

    // CL 21 trying to store 7th-level Spell Turning -> ILLEGAL (hard cap = 6!)
    const cl21Attempt = registerContingency(state0, {
      caster: { id: "wiz-1", name: "Ezren", casterLevel: 21 },
      companionSpellUuid: "Compendium.pf1.spells.Item.spell-turning",
      companionSpellName: "Spell Turning",
      companionSpellLevel: 7,
      triggerCondition: "If targeted by a hostile spell",
    });
    expect(cl21Attempt.ok).toBe(false);
    expect(cl21Attempt.maxAllowedSpellLevel).toBe(6);

    // Non-personal companion spell -> ILLEGAL
    const nonPersonal = registerContingency(state0, {
      caster: { id: "wiz-1", name: "Ezren", casterLevel: 12 },
      companionSpellUuid: "Compendium.pf1.spells.Item.fireball",
      companionSpellName: "Fireball",
      companionSpellLevel: 3,
      triggerCondition: "If attacked",
      affectsCasterPerson: false,
    });
    expect(nonPersonal.ok).toBe(false);

    // CL 12 storing 4th-level Dimension Door -> LEGAL!
    const armed1 = registerContingency(state0, {
      id: "cont-1",
      caster: { id: "wiz-1", name: "Ezren", casterLevel: 12 },
      companionSpellUuid: "Compendium.pf1.spells.Item.dimension-door",
      companionSpellName: "Dimension Door",
      companionSpellLevel: 4,
      triggerCondition: "If grappled",
    });
    expect(armed1.ok).toBe(true);
    expect(armed1.contingency?.status).toBe("armed");
    expect(armed1.contingency?.slotAlreadyPaidAtCast).toBe(true);

    // Casting a second Contingency automatically dispels the first (CRB p. 259)
    const armed2 = registerContingency(armed1.state, {
      id: "cont-2",
      caster: { id: "wiz-1", name: "Ezren", casterLevel: 12 },
      companionSpellUuid: "Compendium.pf1.spells.Item.stoneskin",
      companionSpellName: "Stoneskin",
      companionSpellLevel: 4,
      triggerCondition: "If struck in melee",
    });
    expect(armed2.ok).toBe(true);
    expect(armed2.replacedContingencyId).toBe("cont-1");
    expect(armed2.state.contingencies["cont-1"]?.status).toBe("dispelled");
    expect(armed2.state.contingencies["cont-2"]?.status).toBe("armed");

    // 1-click firing discharges without spending an additional daily slot!
    const fired = fireContingency(armed2.state, "cont-2");
    expect(fired.ok).toBe(true);
    expect(fired.fired).toBe(true);
    expect(fired.consumesAdditionalDailySlot).toBe(false);
    expect(fired.dailySlotDelta).toBe(0);
    expect(fired.actionCost).toBe("none");
    expect(fired.companionSpellName).toBe("Stoneskin");
    expect(fired.state.contingencies["cont-2"]?.status).toBe("fired");

    // Cannot fire the same Contingency twice
    const refire = fireContingency(fired.state, "cont-2");
    expect(refire.ok).toBe(false);
    expect(refire.fired).toBe(false);
  });
});

describe("P2-4: GM-Only Disbelief Tracker, Zero-Clutter Caster HUD, Template & CSS", () => {
  it("enforces strict GM-only visibility and click-only opening on the Disbelief Tracker", () => {
    const gnome = createGnomeIllusionist();
    const placed = placeFigmentMarker(createFigmentManagerState(), {
      id: "marker-1",
      spellKey: "major_image",
      targetKind: "creature",
      caster: gnome,
      isFleeting: true,
      mindBlankProtected: true,
      observers: [
        { observerId: "obs-1", name: "Bandit", ownerUserId: "user-gm", willSaveBonus: 2, initialBeliefState: "interacted" },
        { observerId: "obs-2", name: "Valeros", ownerUserId: "user-valeros", willSaveBonus: 5, initialBeliefState: "believes" },
      ],
    });

    // Non-GM NEVER sees the Disbelief Tracker or any marker DC / observer belief data
    const playerCtx = prepareDisbeliefTrackerContext({
      isGm: false,
      marker: placed.marker,
      isOpen: true,
    });
    expect(playerCtx.authorized).toBe(false);
    expect(playerCtx.visible).toBe(false);
    expect(playerCtx.open).toBe(false);
    expect(playerCtx.marker).toBeNull();
    expect(playerCtx.observers).toEqual([]);

    // Non-GM and hover interactions cannot open UI state
    const initialUi = createDisbeliefTrackerState();
    expect(
      openDisbeliefTracker(initialUi, { isGm: false, markerId: "marker-1", interaction: "click" }).open,
    ).toBe(false);
    expect(
      openDisbeliefTracker(initialUi, { isGm: true, markerId: "marker-1", interaction: "hover" }).open,
    ).toBe(false);

    // GM explicit click opens tracker on demand
    const openedUi = openDisbeliefTracker(initialUi, {
      isGm: true,
      markerId: "marker-1",
      interaction: "click",
      selectedObserverIds: ["obs-1"],
    });
    expect(openedUi.open).toBe(true);

    const gmCtx = prepareDisbeliefTrackerContext({
      isGm: true,
      marker: placed.marker,
      isOpen: openedUi.open,
      selectedObserverIds: openedUi.selectedObserverIds,
    });
    expect(gmCtx.authorized).toBe(true);
    expect(gmCtx.visible).toBe(true);
    expect(gmCtx.marker?.spellName).toBe("Major Image");
    expect(gmCtx.marker?.dc).toBe(placed.marker.dc);
    expect(gmCtx.marker?.isFleeting).toBe(true);
    expect(gmCtx.marker?.mindBlankProtected).toBe(true);
    expect(gmCtx.observers).toHaveLength(2);
    expect(gmCtx.observers[0]?.isSelected).toBe(true);
    expect(gmCtx.batchTargetIds).toEqual(["obs-1"]);

    // Non-GM action dispatch is rejected without mutating state
    const rejectedDispatch = dispatchDisbeliefTrackerAction(
      placed.state,
      openedUi,
      false,
      { type: "setBeliefState", observerId: "obs-1", beliefState: "disbelieved" },
    );
    expect(rejectedDispatch.authorized).toBe(false);
    expect(rejectedDispatch.managerState.markers["marker-1"]?.observers["obs-1"]?.beliefState).toBe(
      "interacted",
    );

    // GM action dispatch updates observer state and ghosts opacity cleanly
    const gmDispatch = dispatchDisbeliefTrackerAction(
      placed.state,
      openedUi,
      true,
      { type: "setBeliefState", observerId: "obs-2", beliefState: "disbelieved" },
    );
    expect(gmDispatch.authorized).toBe(true);
    expect(gmDispatch.managerState.markers["marker-1"]?.observers["obs-2"]?.opacity).toBe(0.3);
    expect(closeDisbeliefTracker().open).toBe(false);
  });

  it("shows Caster Creative Magic HUD controls ONLY for owned feats and active spells (zero clutter for Fighters)", () => {
    const fighter: CreativeCasterProfile = {
      id: "actor-fighter",
      name: "Valeros",
      casterLevel: 0,
      castingAbilityMod: 0,
      feats: ["Power Attack", "Weapon Focus (Longsword)"],
      classFeatures: ["Weapon Training"],
    };
    const emptyState = createFigmentManagerState();

    // Fighter with no creative feats or active markers gets NOTHING on screen!
    const fighterHud = prepareCasterCreativeHudContext({
      caster: fighter,
      state: emptyState,
    });
    expect(fighterHud.visible).toBe(false);
    expect(fighterHud.hasControls).toBe(false);
    expect(fighterHud.controls).toEqual([]);
    expect(fighterHud.concealToggle).toBeNull();
    expect(fighterHud.contingencyControl).toBeNull();

    // Gnome Illusionist with active Fleeting Major Image + Effortless Trickery + Shadow Gambit + armed Contingency + Conceal Spell
    const gnome = createGnomeIllusionist();
    let state = createFigmentManagerState();
    const placed = placeFigmentMarker(state, {
      id: "gnome-major",
      spellKey: "major_image",
      caster: gnome,
      isFleeting: true,
    });
    state = placed.state;
    const armed = registerContingency(state, {
      id: "gnome-cont",
      caster: gnome,
      companionSpellUuid: "Compendium.pf1.spells.Item.dimension-door",
      companionSpellName: "Dimension Door",
      companionSpellLevel: 4,
      triggerCondition: "If grappled",
    });
    state = armed.state;

    const gnomeHud = prepareCasterCreativeHudContext({
      caster: gnome,
      state,
      concealSpellActive: true,
    });
    expect(gnomeHud.visible).toBe(true);
    expect(gnomeHud.controls.map((c) => c.label)).toEqual([
      "Maintain [Swift]",
      "Dismiss (Swift)",
      "Shadow Gambit",
      "Fire Contingency",
      "Conceal Spell",
    ]);
    expect(gnomeHud.concealToggle?.active).toBe(true);
    expect(gnomeHud.contingencyControl?.secondaryText).toContain("Dimension Door");

    // Once marker is dismissed and Contingency fired, ONLY the owned Conceal Spell toggle remains!
    const afterDismiss = dismissFigmentMarker(state, "gnome-major", { swift: true }).state;
    const afterFire = fireContingency(afterDismiss, "gnome-cont").state;
    const cleanHud = prepareCasterCreativeHudContext({
      caster: gnome,
      state: afterFire,
    });
    expect(cleanHud.controls.map((c) => c.label)).toEqual(["Conceal Spell"]);

    // Stopping concentration on a non-fleeting Major Image hides BOTH Maintain [Swift] and Shadow Gambit while lingering (Inner Sea Magic p. 15 requires ongoing control!)
    const lingerState = stopConcentration(
      placeFigmentMarker(createFigmentManagerState(), {
        id: "gnome-linger",
        spellKey: "major_image",
        caster: gnome,
        isFleeting: false,
      }).state,
      "gnome-linger",
    ).state;
    const lingerHud = prepareCasterCreativeHudContext({
      caster: gnome,
      state: lingerState,
    });
    expect(lingerHud.controls.map((c) => c.label)).toEqual([
      "Conceal Spell",
    ]);
  });

  it("ships zero-clutter Handlebars template and lightningcss-clean dark/light @scope CSS", () => {
    const hbsPath = path.join(REPO_ROOT, "public/templates/ux-next/disbelief-tracker.hbs");
    const cssPath = path.join(REPO_ROOT, "css/next/creative-magic.css");
    const hbs = fs.readFileSync(hbsPath, "utf8");
    const css = fs.readFileSync(cssPath, "utf8");

    expect(DISBELIEF_TRACKER_TEMPLATE).toBe("systems/pf1-next/templates/ux-next/disbelief-tracker.hbs");
    expect(DISBELIEF_TRACKER_APP_CONFIG.parts.tracker.template).toBe(DISBELIEF_TRACKER_TEMPLATE);

    // Progressive Disclosure & Zero Clutter template assertions
    expect(hbs).toContain("{{#if visible}}");
    expect(hbs).toContain('role="dialog"');
    expect(hbs).toContain("pf1n-app-shell");
    expect(hbs).toContain("pf1n-segmented");
    expect(hbs).toContain("pf1n-tag");
    expect(hbs).toContain("pf1n-subtabs");
    expect(hbs).toContain("pf1n-pager");
    expect(hbs).toContain('data-action="switchDisbeliefTab"');
    expect(hbs).toContain('data-action="setDisbeliefPage"');
    expect(hbs).toContain('data-action="setBeliefState"');
    expect(hbs).toContain('data-action="rollObserverDisbelief"');
    expect(hbs).toContain('data-action="rollBatchDisbelief"');
    expect(hbs).toContain('data-action="closeDisbeliefTracker"');
    expect(hbs).not.toContain("data-tooltip");
    expect(hbs).not.toMatch(/\btitle="/);
    expect(hbs).not.toMatch(/\bstyle\s*=/i);
    expect(hbs).not.toMatch(/<details[^>]*\bopen\b/);
    expect(hbs).not.toContain("rules loaded");
    expect(hbs).not.toContain("bench-pressing");

    // Token-pure @scope CSS assertions + lightningcss zero-warning compilation
    const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(cssNoComments.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(cssNoComments.match(/\brgba?\s*\(/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/\bhsla?\s*\(/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/--pf1-cm-/g) ?? []).toEqual([]);
    expect(cssNoComments.match(/999px/gi) ?? []).toEqual([]);
    expect(cssNoComments.match(/\bopacity\s*:\s*0?\.\d+/gi) ?? []).toEqual([]);
    expect(css).toContain("@scope (.pf1-next-disbelief-tracker)");
    expect(css).toContain("@scope (.pf1-next-creative-hud)");
    expect(css).toContain("font-family: var(--pf1n-font-display)");
    expect(css).toContain(".pf1n-app .pf1-next-dt-close");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");

    const compiled = lightningTransform({
      filename: "css/next/creative-magic.css",
      code: Buffer.from(css),
      minify: true,
      targets: { chrome: 146 << 16, firefox: 150 << 16 },
    });
    expect(compiled.warnings).toEqual([]);
    expect(compiled.code.byteLength).toBeGreaterThan(0);
  });
});
