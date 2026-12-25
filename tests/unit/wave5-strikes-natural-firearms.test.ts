/**
 * Wave 5 Regression & RAW Verification Suite:
 * - Tier-2 Combined Natural & Mixed Weapon+Natural Full Attack Routines (#24.5)
 * - Paused Stances, Zero Double-Stacking Stance sourceTags, Vital Strike & Charge (#24.1, #24.2, #24.3, #24.18)
 * - Flurry of Blows, Double Weapons, Thrown TWF, Power Attack/Deadly Aim/Piranha Strike & Cleave (#24.6–#24.8, #24.15–#24.16, #24.19–#24.20)
 * - Firearms Misfire/Explosion/Scatter/Era/Reload, Splash/Bombs, Criticals, P2 Polish & Alignment DR Bypass (#24.9–#24.11, #24.13–#24.14, #24.17, #24.P2, #26.1)
 *
 * Provenance: original_book_verified: false.
 */

import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NATURAL_PRIMARY,
  buildCombinedFullAttackRoutine,
  buildUnifiedStrikes,
  computeFirearmEffectiveReloadAction,
  inferDefaultNaturalPrimary,
  normalizeLimbId,
  resolveRoutineLimbBudget,
  type StrikeActorState,
  type StrikeItemInput,
} from "../../module/combat-next/strike-factory";
import {
  buildAttackChatCardContext,
  buildFullAttackSequence,
  createSequenceRng,
  resolveAction,
  resolveCleaveSequence,
  resolveScatterConeAttack,
  strikeDamagePartsToInstances,
  type TargetCombatProfile,
} from "../../module/combat-next/action-resolver";
import { evaluateCriticalSpec } from "../../module/rules/elements/critical-spec";
import { PF1eActorPreparationPipeline } from "../../module/rules/pipeline";
import { instantiateCoreTemplate } from "../../module/rules/templates/core-mechanics";
import { prepareStrikesContext } from "../../module/ux-next/sheets/strikes-part";
import {
  STANDARD_ATTACK_ONLY_STANCES,
  filterStancesForStrike,
  prepareAttackSubmissionPlan,
} from "../../module/ux-next/sheets/friction-helpers";
import {
  adaptFoundryTokenToTactical,
  buildDefaultAttackFormState,
  buildPipelineBundleFromActor,
  computeAttackDialogPreview,
  computeCombinedRoutinePreview,
  evaluateLiveTacticalSituation,
  executeCombinedRoutineRoll,
  synthesizeActorStanceRules,
  type LiveTacticalSituation,
} from "../../module/applications/actor/alt-tactical-bridge.mjs";

const EMPTY_CTX = { options: new Set<string>(), values: new Map<string, number | string>() };

function makeUntargetedTactical(): LiveTacticalSituation {
  return {
    hasAttackerToken: false,
    hasTargetToken: false,
    attackerToken: null,
    targetToken: null,
    targetName: null,
    targetTokenId: null,
    targetTokenUuid: null,
    targetIsEvil: null,
    multiTargetNote: null,
    distanceFt: null,
    effectiveReachFt: 5,
    rangeIncrementFt: null,
    inRange: true,
    rangeStatus: "no-target",
    rangeSeverity: "info",
    rangePenalty: 0,
    rangeMessage: "No target",
    autoFlanking: false,
    flankingBonus: 2,
    flankingAllies: [],
    autoFlankingReason: "No target",
    targetProneAuto: false,
    autoConcealmentPercent: 0,
  };
}

function makeTarget(overrides: Partial<TargetCombatProfile> = {}): TargetCombatProfile {
  return {
    tokenId: "tgt-1",
    name: "Target Dummy",
    ac: 15,
    touchAc: 10,
    flatFootedAc: 12,
    cmd: 18,
    ...overrides,
  };
}

describe("Wave 5.1 — Tier-2 Combined Natural & Mixed Weapon+Natural Full Attack Routines (#24.5, #24.20)", () => {
  it("normalizes limb aliases, accounts for non-buckler shields, and decrements multi-count claws accurately", () => {
    expect(normalizeLimbId("right_hand")).toBe("hand-main");
    expect(normalizeLimbId("left-hand")).toBe("hand-off");
    expect(normalizeLimbId("both_hands")).toBe("hands-both");

    const claws = { id: "nat-claws", name: "2 Claws", naturalCount: 2 };
    const bite = { id: "nat-bite", name: "Bite", naturalCount: 1 };

    // 1H Longsword + 2 Claws + Bite => 1 free claw + 1 bite
    const oneHanded = resolveRoutineLimbBudget(
      [{ id: "w1", name: "Longsword", grip: "1h", weaponSubtype: "1h" }],
      [],
      [claws, bite],
    );
    expect(oneHanded.occupiedHands).toBe(1);
    expect(oneHanded.availableNaturals.map((n) => [n.item.id, n.effectiveCount])).toEqual([
      ["nat-claws", 1],
      ["nat-bite", 1],
    ]);

    // 1H Longsword + Heavy Shield + 2 Claws + Bite => 0 free claws, 1 free bite
    const swordAndBoard = resolveRoutineLimbBudget(
      [{ id: "w1", name: "Longsword", grip: "1h", weaponSubtype: "1h" }],
      [{ id: "sh1", name: "Heavy Steel Shield", equipped: true, subType: "shield" }],
      [claws, bite],
    );
    expect(swordAndBoard.occupiedHands).toBe(2);
    expect(swordAndBoard.availableNaturals.map((n) => [n.item.id, n.effectiveCount])).toEqual([
      ["nat-bite", 1],
    ]);

    // 1H Longsword + Buckler => buckler does NOT occupy a hand -> 1 free claw remains
    const withBuckler = resolveRoutineLimbBudget(
      [{ id: "w1", name: "Longsword", grip: "1h", weaponSubtype: "1h" }],
      [{ id: "sh2", name: "Mithral Buckler", equipped: true, subType: "shield" }],
      [claws, bite],
    );
    expect(withBuckler.occupiedHands).toBe(1);
    expect(withBuckler.availableNaturals.find((n) => n.item.id === "nat-claws")?.effectiveCount).toBe(1);

    // 2H Greatsword + 2 Claws + Bite => 0 claws, 1 bite
    const twoHanded = resolveRoutineLimbBudget(
      [{ id: "w2", name: "Greatsword", grip: "2h", weaponSubtype: "2h" }],
      [],
      [claws, bite],
    );
    expect(twoHanded.occupiedHands).toBe(2);
    expect(twoHanded.availableNaturals.map((n) => [n.item.id, n.effectiveCount])).toEqual([
      ["nat-bite", 1],
    ]);
  });

  it("defaults Bestiary primary vs secondary natural attack types when naturalPrimary is unset", () => {
    expect(DEFAULT_NATURAL_PRIMARY.bite).toBe(true);
    expect(DEFAULT_NATURAL_PRIMARY.claw).toBe(true);
    expect(DEFAULT_NATURAL_PRIMARY.wing).toBe(false);
    expect(DEFAULT_NATURAL_PRIMARY.hoof).toBe(false);
    expect(DEFAULT_NATURAL_PRIMARY.tentacle).toBe(false);
    expect(inferDefaultNaturalPrimary("2 Wings")).toBe(false);
    expect(inferDefaultNaturalPrimary("Tail Slap")).toBe(false);
    expect(inferDefaultNaturalPrimary("2 Claws")).toBe(true);
  });

  it("builds pure Combined Natural Full Attack for Dragon (Bite + 2 Claws + 2 Wings) with single Haste on primary Bite", () => {
    const dragon: StrikeActorState = {
      actorId: "dragon-1",
      bab: 10,
      level: 10,
      abilityMods: { str: 6, dex: 1, con: 4, int: 2, wis: 2, cha: 2 },
    };
    const items: StrikeItemInput[] = [
      // Deliberately list secondary Wings FIRST to verify combined routine picks primary Bite for Haste!
      { id: "nat-wings", name: "Wings", type: "attack", subType: "natural", naturalCount: 2, damageDice: "1d6", damageTypes: ["bludgeoning"] },
      { id: "nat-bite", name: "Bite", type: "attack", subType: "natural", naturalCount: 1, damageDice: "2d6", damageTypes: ["piercing", "slashing", "bludgeoning"] },
      { id: "nat-claws", name: "Claws", type: "attack", subType: "natural", naturalCount: 2, damageDice: "1d8", damageTypes: ["slashing"] },
    ];

    const routine = buildCombinedFullAttackRoutine(dragon, items, { haste: true, powerAttack: true }, "natural");
    expect(routine).not.toBeNull();
    expect(routine!.mode).toBe("natural");
    expect(routine!.label).toBe("Full Natural Attack");
    // 2 Wings + 1 Bite + 1 Haste Bite + 2 Claws = 6 total attacks (strictly ONE Haste!)
    expect(routine!.routineSlots).toHaveLength(6);
    const hasteSlots = routine!.routineSlots.filter((s) => s.kind === "haste");
    expect(hasteSlots).toHaveLength(1);
    expect(hasteSlots[0]!.sourceItemId).toBe("nat-bite");

    // BAB 10 + Str 6 + Haste 1 - PA 3 = +14 primary; secondary Wings = +14 - 5 = +9
    const biteSlot = routine!.routineSlots.find((s) => s.sourceItemId === "nat-bite" && s.kind !== "haste")!;
    const wingSlot = routine!.routineSlots.find((s) => s.sourceItemId === "nat-wings")!;
    expect(biteSlot.attackBonus).toBe(14);
    expect(wingSlot.attackBonus).toBe(9);
    // Primary damage flat = Str 6 + PA 6 = 12; Secondary damage flat = floor(6*0.5)=3 + PA 3 = 6
    expect(biteSlot.damageParts[0]!.flat).toBe(12);
    expect(wingSlot.damageParts[0]!.flat).toBe(6);
  });

  it("builds Mixed Weapon+Natural Full Attack (Demon with Greatsword + Bite + 2 Claws): blocks claws, demotes Bite to secondary, single Haste on weapon", () => {
    const demon: StrikeActorState = {
      actorId: "demon-1",
      bab: 8,
      level: 8,
      abilityMods: { str: 6, dex: 2, con: 4, int: 1, wis: 1, cha: 2 },
    };
    const items: StrikeItemInput[] = [
      { id: "wpn-gs", name: "Greatsword", type: "weapon", equipped: true, weaponSubtype: "2h", held: "2h", damageDice: "2d6", damageTypes: ["slashing"] },
      { id: "nat-bite", name: "Bite", type: "attack", subType: "natural", naturalPrimary: true, naturalCount: 1, damageDice: "1d8", damageTypes: ["piercing"] },
      { id: "nat-claws", name: "Claws", type: "attack", subType: "natural", naturalPrimary: true, naturalCount: 2, damageDice: "1d6", damageTypes: ["slashing"] },
    ];

    const mixed = buildCombinedFullAttackRoutine(demon, items, { haste: true }, "mixed");
    expect(mixed).not.toBeNull();
    // Greatsword (+15/+15 Haste/+10) + Bite (+10 secondary) = 4 slots; 2 Claws blocked by 2H hands!
    expect(mixed!.routineSlots).toHaveLength(4);
    expect(mixed!.routineSlots.some((s) => s.sourceItemId === "nat-claws")).toBe(false);
    const hasteSlots = mixed!.routineSlots.filter((s) => s.kind === "haste");
    expect(hasteSlots).toHaveLength(1);
    expect(hasteSlots[0]!.sourceItemId).toBe("wpn-gs");

    const biteSlot = mixed!.routineSlots.find((s) => s.sourceItemId === "nat-bite")!;
    // BAB 8 + Str 6 + Haste 1 - 5 secondary = +10; 0.5x Str = +3
    expect(biteSlot.attackBonus).toBe(10);
    expect(biteSlot.damageParts[0]!.flat).toBe(3);
  });

  it("enforces zero-clutter gate on prepareStrikesContext (null for standard Fighter, bar for Dragon/Mixed)", () => {
    const fighter: StrikeActorState = {
      actorId: "f1",
      bab: 6,
      abilityMods: { str: 4, dex: 1, con: 2, int: 0, wis: 0, cha: 0 },
    };
    const fighterCtx = prepareStrikesContext({
      actorState: fighter,
      items: [{ id: "w1", name: "Longsword", type: "weapon", equipped: true, weaponSubtype: "1h", held: "1h", damageDice: "1d8", damageTypes: ["slashing"] }],
    });
    expect(fighterCtx.hasCombinedRoutine).toBe(false);
    expect(fighterCtx.combinedRoutine).toBeNull();

    // Mixed actor with Greatsword + Bite + Wings shows primary Mixed + subtle secondary Natural Only
    const mixedCtx = prepareStrikesContext({
      actorState: fighter,
      items: [
        { id: "w1", name: "Greatsword", type: "weapon", equipped: true, weaponSubtype: "2h", held: "2h", damageDice: "2d6", damageTypes: ["slashing"] },
        { id: "n1", name: "Bite", type: "attack", subType: "natural", damageDice: "1d8", damageTypes: ["piercing"] },
        { id: "n2", name: "Wings", type: "attack", subType: "natural", naturalCount: 2, damageDice: "1d6", damageTypes: ["bludgeoning"] },
      ],
    });
    expect(mixedCtx.hasCombinedRoutine).toBe(true);
    expect(mixedCtx.combinedRoutine!.primaryMode).toBe("mixed");
    expect(mixedCtx.combinedRoutine!.secondaryNaturalMode).toBe("natural");
  });

  it("resolves heterogeneous Combined Natural slots in ONE resolveAction call, tracking Stoneskin DR pool & Mirror Image sequentially", () => {
    const target = makeTarget({
      ac: 14,
      mirrorImages: 1,
      defense: {
        dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 15, sourceLabel: "Stoneskin" }],
        energyResistance: [],
        hardness: 0,
      },
    });
    // Slot 0 (Bite): d20=15 -> hits, mirror image d2=2 -> pops figment!
    // Slot 1 (Claw 1): d20=15 -> hits real target, dmg 8+6=14 -> Stoneskin absorbs 10 (5 left), deals 4 HP
    // Slot 2 (Claw 2): d20=15 -> hits real target, dmg 6+6=12 -> Stoneskin absorbs remaining 5 (0 left), deals 7 HP
    const res = resolveAction({
      actionName: "Full Natural Attack",
      attackKind: "melee",
      baseAttackBonus: 12,
      fullAttack: true,
      damageInstances: [],
      attacks: [
        {
          label: "Bite",
          iterativePenalty: 0,
          isNaturalAttack: true,
          damageInstances: [{ id: "b1", label: "Bite", damageType: "piercing", category: "weapon-base", formula: "1d8", flatBonus: 6, multiplyOnCrit: true }],
          onHitConditions: [{ conditionId: "poison", label: "Wyvern Poison", save: { type: "fort", dc: 17 } }],
        },
        {
          label: "Claw 1",
          iterativePenalty: 0,
          isNaturalAttack: true,
          damageInstances: [{ id: "c1", label: "Claw", damageType: "slashing", category: "weapon-base", formula: "1d8", flatBonus: 6, multiplyOnCrit: true }],
        },
        {
          label: "Claw 2",
          iterativePenalty: 0,
          isNaturalAttack: true,
          damageInstances: [{ id: "c2", label: "Claw", damageType: "slashing", category: "weapon-base", formula: "1d8", flatBonus: 6, multiplyOnCrit: true }],
        },
      ],
      target,
      rng: createSequenceRng([15, 2, 15, 8, 15, 6]),
    });

    expect(res.attacks).toHaveLength(3);
    expect(res.attacks[0]!.hitStatus).toBe("mirror-image-popped");
    expect(res.finalMirrorImagesRemaining).toBe(0);
    expect(res.attacks[1]!.finalHpDamage).toBe(4);
    expect(res.attacks[2]!.finalHpDamage).toBe(7);
    expect(res.totalFinalHpDamage).toBe(11);
  });
});

describe("Wave 5.2 — Paused Stances, Zero Double-Stacking sourceTags, Vital Strike & Charge (#24.1, #24.2, #24.3, #24.18)", () => {
  it("prevents double-stacking of EitR Defensive Stance and core-mechanics.ts Power Attack / Rapid Shot / TWF", () => {
    const pipeline = new PF1eActorPreparationPipeline();
    // EitR Defensive Stance via core-mechanics + strike-factory: BAB 4 => step 2 => -2 atk (NEVER -4!)
    const prepEitr = pipeline.prepare({
      actorId: "eitr-1",
      rulesetVariant: "eitr_2021",
      level: 4,
      bab: 4,
      baseAbilities: { str: 14, dex: 12, con: 12, int: 10, wis: 10, cha: 10 },
      baseRollContext: EMPTY_CTX,
      rules: instantiateCoreTemplate("defensive-stance"),
      rollOptionToggles: { "self:mode:defensive-stance": true },
    });
    const eitrStrikes = buildUnifiedStrikes(
      prepEitr,
      [{ id: "w1", name: "Longsword", type: "weapon", equipped: true, weaponSubtype: "1h", held: "1h", damageDice: "1d8", damageTypes: ["slashing"] }],
      ["self:mode:defensive-stance"],
    );
    // BAB 4 + Str 2 - Defensive Stance 2 = +4 (NOT +2!)
    expect(eitrStrikes[0]!.attacks[0]!.bonus).toBe(4);

    // 1PP Power Attack via core-mechanics + strike-factory at BAB 8 => -3 atk / +6 1H dmg (NEVER -6 / +12!)
    const prepPa = pipeline.prepare({
      actorId: "pa-1",
      rulesetVariant: "paizo_1pp",
      level: 8,
      bab: 8,
      baseAbilities: { str: 16, dex: 10, con: 12, int: 10, wis: 10, cha: 10 },
      baseRollContext: EMPTY_CTX,
      rules: instantiateCoreTemplate("power-attack"),
      rollOptionToggles: { "self:mode:power-attack": true },
    });
    const paStrikes = buildUnifiedStrikes(
      prepPa,
      [{ id: "w1", name: "Longsword", type: "weapon", equipped: true, weaponSubtype: "1h", held: "1h", damageDice: "1d8", damageTypes: ["slashing"] }],
      ["self:mode:power-attack"],
    );
    // BAB 8 + Str 3 - PA 3 = +8; dmg flat = Str 3 + PA 6 = +9
    expect(paStrikes[0]!.attacks[0]!.bonus).toBe(8);
    expect(paStrikes[0]!.breakdown.damageTotal).toBe(9);

    // Bridge-synthesized Defensive Stance also never double-stacks with strike-factory
    const eitrRules = synthesizeActorStanceRules([], new Set(["self:mode:defensive-stance"]), {}, {});
    expect(eitrRules.find((r) => r.sourceTag === "stance:defensive-stance:atk")).toBeDefined();
  });

  it("gates Vital Strike strictly on Standard Attack (or EitR Savage Charge), takes max tier only, and multiplies dice terms only", () => {
    const fighter16: StrikeActorState = {
      actorId: "f16",
      bab: 16,
      level: 16,
      abilityMods: { str: 6, dex: 1, con: 2, int: 0, wis: 0, cha: 0 },
    };
    const gs: StrikeItemInput = {
      id: "gs",
      name: "Greatsword",
      type: "weapon",
      equipped: true,
      weaponSubtype: "2h",
      held: "2h",
      damageDice: "2d6",
      damageTypes: ["slashing"],
    };

    // Full Attack: Vital Strike MUST NOT apply!
    const fullAttackStrikes = buildUnifiedStrikes(
      fighter16,
      [gs],
      { options: ["action:full-attack", "self:mode:vital-strike", "self:mode:improved-vital-strike", "self:mode:greater-vital-strike"], includeUnarmed: false },
    );
    expect(fullAttackStrikes[0]!.damageParts.some((p) => p.category === "vital-strike")).toBe(false);

    // Standard Attack with all 3 tiers: MUST apply ONLY Greater (+6d6, total 8d6 — NEVER +12d6!)
    const stdStrikes = buildUnifiedStrikes(
      fighter16,
      [gs],
      { options: ["action:standard-attack", "self:mode:vital-strike", "self:mode:improved-vital-strike", "self:mode:greater-vital-strike"], includeUnarmed: false },
    );
    const vsParts = stdStrikes[0]!.damageParts.filter((p) => p.category === "vital-strike");
    expect(vsParts).toHaveLength(1);
    expect(vsParts[0]!.formula).toBe("6d6");

    // Weapon formula with flat constant "1d8+2" -> multiplies ONLY "1d8", never "+2"!
    const flatBonusWeapon: StrikeItemInput = { ...gs, id: "w-flat", name: "Relic Blade", damageDice: "1d8+2" };
    const flatVs = buildUnifiedStrikes(
      fighter16,
      [flatBonusWeapon],
      { options: ["action:standard-attack", "self:mode:improved-vital-strike"], includeUnarmed: false },
    );
    expect(flatVs[0]!.damageParts.find((p) => p.category === "vital-strike")?.formula).toBe("2d8");

    // Charge under 1PP blocks Vital Strike; Charge under EitR + Savage Charge unlocks it
    const charge1pp = buildUnifiedStrikes(
      { ...fighter16, rulesetVariant: "paizo_1pp" },
      [gs],
      { options: ["action:charge", "self:feat:savage-charge", "self:mode:improved-vital-strike"], includeUnarmed: false },
    );
    expect(charge1pp[0]!.damageParts.some((p) => p.category === "vital-strike")).toBe(false);

    const chargeEitr = buildUnifiedStrikes(
      { ...fighter16, rulesetVariant: "eitr_2021" },
      [gs],
      { options: ["action:charge", "self:feat:savage-charge", "self:mode:improved-vital-strike"], includeUnarmed: false },
    );
    expect(chargeEitr[0]!.damageParts.find((p) => p.category === "vital-strike")?.formula).toBe("4d6");

    // friction-helpers STANDARD_ATTACK_ONLY_STANCES pauses Vital Strike & Cleave on Full Attack
    expect(STANDARD_ATTACK_ONLY_STANCES.has("self:mode:vital-strike")).toBe(true);
    expect(STANDARD_ATTACK_ONLY_STANCES.has("self:mode:cleave")).toBe(true);
    const filteredFull = filterStancesForStrike(
      [
        { id: "self:mode:vital-strike", label: "Vital Strike", active: true },
        { id: "self:mode:cleave", label: "Cleave", active: true },
      ],
      { category: "melee", mode: "full" },
    );
    expect(filteredFull.every((s) => s.paused && s.pauseReason === "Requires Standard Attack")).toBe(true);
  });

  it("pauses Rapid Shot & Manyshot on Single Attack and blocks Fatigued Charge in prepareAttackSubmissionPlan", () => {
    const planSingle = prepareAttackSubmissionPlan({
      category: "ranged",
      mode: "single",
      statuses: [],
      weapon: { label: "Longbow", weaponGroups: ["bows"] },
      activeStances: ["self:mode:rapid-shot", "self:mode:manyshot", "self:mode:deadly-aim"],
    });
    expect(planSingle.effectiveStances).toEqual(["self:mode:deadly-aim"]);
    expect(planSingle.pausedModes).toEqual(["self:mode:rapid-shot", "self:mode:manyshot"]);
    expect(planSingle.actionModeTag).toBe("action:standard-attack");

    // Fatigued actor toggling Charge in dialog (`charge: true`) MUST be blocked!
    const fatiguedCharge = prepareAttackSubmissionPlan({
      category: "melee",
      mode: "full",
      statuses: new Set(["fatigued"]),
      weapon: { label: "Greatsword", weaponGrip: "2h" },
      activeStances: [],
      charge: true,
    });
    expect(fatiguedCharge.blockedWithoutOverride).toBe(true);
    expect(fatiguedCharge.conditionGates.blocks.some((b) => b.code === "fatigued-charge")).toBe(true);
    expect(fatiguedCharge.actionModeTag).toBe("action:charge");
  });

  it("clamps Charge in Full Attack mode to 1 attack without Pounce, and preserves full attacks WITH Pounce", () => {
    const strike = buildUnifiedStrikes(
      { bab: 11, abilityMods: { str: 4, dex: 1, con: 2, int: 0, wis: 0, cha: 0 } },
      [{ id: "w1", name: "Greatsword", type: "weapon", equipped: true, weaponSubtype: "2h", held: "2h", damageDice: "2d6", damageTypes: ["slashing"] }],
      { includeUnarmed: false },
    )[0]!;

    const fighterNoPounce = { id: "f1", name: "Fighter", items: [] };
    const prevNoPounce = computeAttackDialogPreview({
      strike,
      mode: "full",
      tactical: makeUntargetedTactical(),
      formState: { charge: true },
      actor: fighterNoPounce,
    });
    expect(prevNoPounce.previewChips).toHaveLength(1);

    const barbarianPounce = { id: "b1", name: "Barbarian", items: [{ id: "p1", name: "Pounce", type: "feat", system: {} }] };
    const prevPounce = computeAttackDialogPreview({
      strike,
      mode: "full",
      tactical: makeUntargetedTactical(),
      formState: { charge: true },
      actor: barbarianPounce,
    });
    expect(prevPounce.previewChips).toHaveLength(3);
  });
});

describe("Wave 5.3 — Flurry of Blows, Double Weapons, Thrown TWF, Power Attack/Deadly Aim/Piranha Strike & Cleave", () => {
  it("resolves Unchained Monk L12 (+2 full-BAB), Chained Monk L8 (Monk BAB, -2, L8 offhand, 1.0x Str/PA), Brawler L8, and Armor block (#24.6)", () => {
    const staff: StrikeItemInput = {
      id: "qs",
      name: "Quarterstaff",
      type: "weapon",
      equipped: true,
      weaponSubtype: "2h",
      held: "2h",
      properties: ["mnk"],
      damageDice: "1d6",
      damageTypes: ["bludgeoning"],
    };

    // L12 Unchained Monk: BAB 12 (3 iteratives) + 2 full-BAB Flurry = 5 attacks!
    const uMonk = buildUnifiedStrikes(
      { bab: 12, level: 12, classes: { "unchained-monk": 12 }, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 3, cha: 0 } },
      [],
      { flurryOfBlows: true, includeUnarmed: true },
    );
    expect(uMonk[0]!.iterativeBonuses).toEqual([16, 16, 16, 11, 6]);

    // L12 Unchained Monk wearing armor -> Flurry blocked (only 3 BAB iteratives)
    const armoredMonk = buildUnifiedStrikes(
      { bab: 12, level: 12, classes: { "unchained-monk": 12 }, wearingArmorOrShield: true, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 3, cha: 0 } },
      [],
      { flurryOfBlows: true, includeUnarmed: true },
    );
    expect(armoredMonk[0]!.iterativeBonuses).toEqual([16, 11, 6]);

    // L8 Chained Monk (BAB 6, Monk 8, Str +4) with 2H Quarterstaff + PA:
    // Flurry BAB = 8, -2 Flurry, -2 PA (BAB 6 step = 2) -> +8/+8/+3/+3 (4 attacks); Str 1.0x (+4) + PA 1.0x (+4) = +8 dmg (NOT 1.5x!)
    const cMonk = buildUnifiedStrikes(
      { bab: 6, level: 8, classes: { monk: 8 }, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 3, cha: 0 } },
      [staff],
      { flurryOfBlows: true, powerAttack: true, includeUnarmed: false },
    );
    expect(cMonk[0]!.iterativeBonuses).toEqual([8, 8, 3, 3]);
    expect(cMonk[0]!.breakdown.damageTotal).toBe(8);

    // L8 Brawler wearing Light Armor (allowed!) vs Shield (blocked!)
    const brawlerLight = buildUnifiedStrikes(
      { bab: 8, level: 8, classes: { brawler: 8 }, wearingArmorOrShield: true, wearingMediumOrHeavyArmorOrShield: false, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 1, cha: 0 } },
      [],
      { flurryOfBlows: true, includeUnarmed: true },
    );
    expect(brawlerLight[0]!.iterativeBonuses).toEqual([10, 10, 5, 5]); // BAB 8 + Str 4 - 2 = +10; L2 (+0) + L8 (-5) + iterative (-5)

    const brawlerShield = buildUnifiedStrikes(
      { bab: 8, level: 8, classes: { brawler: 8 }, wearingArmorOrShield: true, wearingMediumOrHeavyArmorOrShield: true, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 1, cha: 0 } },
      [],
      { flurryOfBlows: true, includeUnarmed: true },
    );
    expect(brawlerShield[0]!.iterativeBonuses).toEqual([12, 7]);
  });

  it("exposes Double Weapon TWF grip (1h main 1.0x Str / 2x PA + synthetic light off-hand 0.5x Str / 1x PA) (#24.7)", () => {
    const doubleAxe: StrikeItemInput = {
      id: "oda",
      name: "Orc Double Axe",
      type: "weapon",
      equipped: true,
      weaponSubtype: "2h",
      held: "2h",
      properties: ["dbl"],
      damageDice: "1d8",
      damageTypes: ["slashing"],
    };
    const actor: StrikeActorState = {
      bab: 8,
      level: 8,
      abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
    };

    const strikes = buildUnifiedStrikes(actor, [doubleAxe], {
      twoWeaponFighting: true,
      improvedTwoWeaponFighting: true,
      powerAttack: true,
      includeUnarmed: false,
    });
    expect(strikes).toHaveLength(2);
    const mainEnd = strikes[0]!;
    const offEnd = strikes[1]!;

    expect(mainEnd.availableGrips).toContain("1h");
    expect(mainEnd.grip).toBe("1h");
    // BAB 8 + Str 4 - PA 3 - TWF(light) 2 = +7; dmg = Str 4 + PA 6 = 10 (NOT 1.5x!)
    expect(mainEnd.attacks[0]!.bonus).toBe(7);
    expect(mainEnd.breakdown.damageTotal).toBe(10);

    expect(offEnd.grip).toBe("offhand");
    // Off-hand light: +7/+2 (ITWF); dmg = 0.5x Str (2) + 0.5x PA (3) = 5
    expect(offEnd.iterativeBonuses).toEqual([7, 2]);
    expect(offEnd.breakdown.damageTotal).toBe(5);
  });

  it("applies actual off-hand weight penalty (-4/-4 TWF, -6/-10 untrained) and EitR GTWF on Thrown TWF (#24.16)", () => {
    const spear: StrikeItemInput = {
      id: "spear",
      name: "Shortspear",
      type: "weapon",
      equipped: true,
      weaponSubtype: "1h",
      held: "thrown",
      properties: ["thr"],
      damageDice: "1d6",
      damageTypes: ["piercing"],
    };
    // 1H thrown weapon with TWF feat: -4 penalty (NOT light -2!), off-hand chip has 0.5x Str delta (-2 for Str +4)
    const trained = buildUnifiedStrikes(
      { bab: 11, rulesetVariant: "eitr_2021", abilityMods: { str: 4, dex: 4, con: 2, int: 0, wis: 0, cha: 0 } },
      [spear],
      { twoWeaponFighting: true, greaterTwoWeaponFighting: true, includeUnarmed: false },
    )[0]!;
    // BAB 11 + Dex 4 - 4 (non-light TWF) = +11; EitR GTWF at BAB 11 grants 3 off-hand throws (+11/+6/+1)
    expect(trained.attacks[0]!.bonus).toBe(11);
    const offChips = trained.attacks.filter((c) => c.kind === "offhand");
    expect(offChips).toHaveLength(3);
    expect(offChips[0]!.damageDelta).toBe(-2); // floor(4*0.5) - 4 = -2

    // Untrained 1H thrown TWF: main -6 (+9), off-hand -10 (+5)
    const untrained = buildUnifiedStrikes(
      { bab: 11, abilityMods: { str: 4, dex: 4, con: 2, int: 0, wis: 0, cha: 0 } },
      [spear],
      { options: ["attack:twf-untrained"], includeUnarmed: false },
    )[0]!;
    expect(untrained.attacks[0]!.bonus).toBe(9);
    expect(untrained.attacks.find((c) => c.kind === "offhand")!.bonus).toBe(5);
  });

  it("enforces Power Attack BAB>=1, touch exclusion, light weapon +2 dmg, CMB penalty, Deadly Aim splash block, Piranha Strike scope, and Cleave (#24.8, #24.15, #24.19, #24.20)", () => {
    // BAB 0 blocks Power Attack
    const bab0 = buildUnifiedStrikes(
      { bab: 0, abilityMods: { str: 3, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } },
      [{ id: "w1", name: "Longsword", type: "weapon", equipped: true, weaponSubtype: "1h", held: "1h", damageDice: "1d8", damageTypes: ["slashing"] }],
      { powerAttack: true, includeUnarmed: false },
    )[0]!;
    expect(bab0.attacks[0]!.bonus).toBe(3);
    expect(bab0.breakdown.damageTotal).toBe(3);

    // Melee touch attack blocks Power Attack
    const meleeTouch = buildUnifiedStrikes(
      { bab: 8, abilityMods: { str: 3, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } },
      [{ id: "t1", name: "Touch of Fatigue", type: "attack", subType: "misc", isTouch: true, weaponSubtype: "light", damageDice: "1d6", damageTypes: ["negative"] }],
      { powerAttack: true, includeUnarmed: false },
    )[0]!;
    expect(meleeTouch.attacks[0]!.bonus).toBe(11); // no -3 PA penalty

    // Primary Light weapon gets +2*step Power Attack damage via core-mechanics.ts (no { not: "item:light" } bug!)
    const pipeline = new PF1eActorPreparationPipeline();
    const lightPaPrep = pipeline.prepare({
      actorId: "light-pa",
      rulesetVariant: "paizo_1pp",
      level: 4,
      bab: 4,
      baseAbilities: { str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      baseRollContext: EMPTY_CTX,
      rules: instantiateCoreTemplate("power-attack"),
      rollOptionToggles: { "self:mode:power-attack": true },
    });
    const lightDagger = buildUnifiedStrikes(
      lightPaPrep,
      [{ id: "dag", name: "Dagger", type: "weapon", equipped: true, weaponSubtype: "light", held: "1h", damageDice: "1d4", damageTypes: ["piercing"] }],
      ["self:mode:power-attack"],
    )[0]!;
    expect(lightDagger.attacks[0]!.bonus).toBe(4); // BAB 4 + Str 2 - PA 2
    expect(lightDagger.breakdown.damageTotal).toBe(6); // Str 2 + PA 4

    // CMB receives Power Attack, Combat Expertise, Fighting Defensively penalties
    const maneuverStrike = buildUnifiedStrikes(
      { bab: 8, abilityMods: { str: 4, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, enabledManeuvers: ["trip"] },
      [],
      { powerAttack: true, fightingDefensively: true, includeUnarmed: false },
    ).find((s) => s.category === "maneuver")!;
    // BAB 8 + Str 4 - PA 3 - FD 4 = +5
    expect(maneuverStrike.attacks[0]!.bonus).toBe(5);

    // Deadly Aim blocked on Splash weapons
    const acidFlask = buildUnifiedStrikes(
      { bab: 8, abilityMods: { str: 0, dex: 4, con: 0, int: 0, wis: 0, cha: 0 } },
      [{ id: "acid", name: "Acid Flask", type: "weapon", equipped: true, weaponSubtype: "splash", isSplash: true, damageDice: "1d6", damageTypes: ["acid"] }],
      { deadlyAim: true, includeUnarmed: false },
    )[0]!;
    expect(acidFlask.attacks[0]!.bonus).toBe(12); // no -3 Deadly Aim
    expect(acidFlask.breakdown.damageTotal).toBe(0);

    // Manyshot blocked on Crossbows & Rays in action-resolver buildFullAttackSequence
    const xbowSeq = buildFullAttackSequence({ bab: 11, fullAttack: true, attackKind: "ranged", isBow: false, toggles: { manyshot: true, rapidShot: true } });
    expect(xbowSeq.some((s) => s.isManyshot)).toBe(false);
    expect(xbowSeq.some((s) => s.isRapidShot)).toBe(true);
    const raySeq = buildFullAttackSequence({ bab: 11, fullAttack: true, attackKind: "ranged-touch", isRayOrSpellTouch: true, toggles: { manyshot: true, rapidShot: true } });
    expect(raySeq.some((s) => s.isManyshot || s.isRapidShot)).toBe(false);

    // action-resolver Power Attack scaling on natural-sole (3x) and natural-secondary (1x)
    const solePa = resolveAction({
      actionName: "Bite",
      attackKind: "melee",
      bab: 8,
      baseAttackBonus: 12,
      weaponGrip: "natural-sole",
      toggles: { powerAttack: true },
      damageInstances: [{ id: "b", label: "Bite", damageType: "piercing", category: "weapon-base", fixedAmount: 10, multiplyOnCrit: true }],
      target: makeTarget({ ac: 10 }),
      rng: createSequenceRng([15]),
    });
    expect(solePa.totalFinalHpDamage).toBe(19); // 10 + 3*3

    const secPa = resolveAction({
      actionName: "Wing",
      attackKind: "melee",
      bab: 8,
      baseAttackBonus: 12,
      weaponGrip: "natural-secondary",
      toggles: { powerAttack: true },
      damageInstances: [{ id: "w", label: "Wing", damageType: "bludgeoning", category: "weapon-base", fixedAmount: 10, multiplyOnCrit: true }],
      target: makeTarget({ ac: 10 }),
      rng: createSequenceRng([15]),
    });
    expect(secPa.totalFinalHpDamage).toBe(13); // 10 + 1*3

    // Piranha Strike: applies to light & natural (0.5x secondary), blocked on 1H non-light finesse Rapier
    const piranhaStrikes = buildUnifiedStrikes(
      { bab: 4, abilityMods: { str: 0, dex: 4, con: 0, int: 0, wis: 0, cha: 0 } },
      [
        { id: "rap", name: "Rapier", type: "weapon", equipped: true, weaponSubtype: "1h", held: "1h", properties: ["fin"], damageDice: "1d6", damageTypes: ["piercing"] },
        { id: "bite", name: "Bite", type: "attack", subType: "natural", naturalPrimary: true, damageDice: "1d6", damageTypes: ["piercing"] },
        { id: "wing", name: "Wing", type: "attack", subType: "natural", naturalPrimary: false, damageDice: "1d4", damageTypes: ["bludgeoning"] },
      ],
      { piranhaStrike: true, weaponFinesse: true, includeUnarmed: false },
    );
    expect(piranhaStrikes.find((s) => s.sourceItemId === "rap")!.breakdown.damageTotal).toBe(0);
    expect(piranhaStrikes.find((s) => s.sourceItemId === "bite")!.breakdown.damageTotal).toBe(4);
    expect(piranhaStrikes.find((s) => s.sourceItemId === "wing")!.breakdown.damageTotal).toBe(2);

    // Cleave & Great Cleave sequence: max 1x/target/round, -2 AC penalty
    const cleaveRes = resolveCleaveSequence({
      mode: "great-cleave",
      baseInput: {
        actionName: "Greataxe",
        attackKind: "melee",
        baseAttackBonus: 12,
        damageInstances: [{ id: "g", label: "Greataxe", damageType: "slashing", category: "weapon-base", fixedAmount: 12, multiplyOnCrit: true }],
      },
      orderedTargets: [
        makeTarget({ tokenId: "gob-1", name: "Goblin 1", ac: 15 }),
        makeTarget({ tokenId: "gob-1", name: "Goblin 1 Dup", ac: 15 }), // skipped (max 1x/target/round!)
        makeTarget({ tokenId: "gob-2", name: "Goblin 2", ac: 15 }),
        makeTarget({ tokenId: "gob-3", name: "Goblin 3", ac: 25 }), // misses -> chain stops!
      ],
      rng: createSequenceRng([10, 10, 2]),
    });
    expect(cleaveRes.acPenaltyApplied).toBe(-2);
    expect(cleaveRes.steps.map((s) => s.targetTokenId)).toEqual(["gob-1", "gob-2", "gob-3"]);
    expect(cleaveRes.steps[0]!.resolution.hitCount).toBe(1);
    expect(cleaveRes.steps[1]!.resolution.hitCount).toBe(1);
    expect(cleaveRes.steps[2]!.resolution.hitCount).toBe(0);
  });
});

describe("Wave 5.4 — Firearms, Splash/Bombs, Criticals, P2 Polish & Alignment DR Bypass (#24.9–#24.17, #24.P2, #26.1)", () => {
  it("classifies Double-Barreled Shotgun as Early, resolves broken Early misfire explosion, alchemical +1 misfire, Scatter cone, and reload cap", () => {
    const strikes = buildUnifiedStrikes(
      { bab: 6, abilityMods: { str: 0, dex: 4, con: 0, int: 0, wis: 0, cha: 0 } },
      [
        { id: "dbs", name: "Double-Barreled Shotgun", type: "weapon", equipped: true, weaponSubtype: "2h", properties: ["fir", "sct"], damageDice: "1d8", damageTypes: ["bludgeoning", "piercing"] },
        { id: "rev", name: "Revolver", type: "weapon", equipped: true, weaponSubtype: "1h", properties: ["fir"], damageDice: "1d8", damageTypes: ["bludgeoning", "piercing"] },
      ],
      { includeUnarmed: false },
    );
    const dbs = strikes.find((s) => s.sourceItemId === "dbs")!;
    const rev = strikes.find((s) => s.sourceItemId === "rev")!;
    expect(dbs.firearmEra).toBe("early");
    expect(dbs.traits).toContain("touch-first-increment");
    expect(rev.firearmEra).toBe("advanced");
    expect(rev.traits).toContain("touch-five-increments");

    // Broken Early Musket (base misfire 2 + 4 broken = 6): rolling nat 4 MUST miss and EXPLODE (Ref DC 12 half, aborts remaining shots)!
    const musketExplosion = resolveAction({
      actionName: "Musket",
      attackKind: "ranged-touch",
      baseAttackBonus: 12,
      fullAttack: true,
      attacks: [{ label: "Shot 1" }, { label: "Shot 2", iterativePenalty: -5 }],
      firearmSpec: { era: "early", baseMisfire: 2, broken: true, explosionFormula: "1d12" },
      damageInstances: [{ id: "m1", label: "Musket", damageType: "bludgeoning", category: "weapon-base", formula: "1d12", multiplyOnCrit: true }],
      target: makeTarget({ touchAc: 10 }),
      rng: createSequenceRng([4, 9]), // d20=4 misfires, explosion 1d12=9
    });
    expect(musketExplosion.firearmExploded).toBe(true);
    expect(musketExplosion.attacks).toHaveLength(1); // aborted remaining shot!
    expect(musketExplosion.attacks[0]!.hitStatus).toBe("miss");
    expect(musketExplosion.attacks[0]!.misfire?.exploded).toBe(true);
    expect(musketExplosion.attacks[0]!.misfire?.explosionDamage).toBe(9);
    expect(musketExplosion.attacks[0]!.misfire?.explosionSaveDc).toBe(12);

    // Unbroken Pistol + Alchemical Cartridge (1 + 1 = misfire 1-2): nat 2 misses & becomes broken
    const pistolMisfire = resolveAction({
      actionName: "Pistol",
      attackKind: "ranged-touch",
      baseAttackBonus: 10,
      firearmSpec: { era: "early", baseMisfire: 1, broken: false, alchemicalCartridge: true },
      damageInstances: [{ id: "p1", label: "Pistol", damageType: "bludgeoning", category: "weapon-base", formula: "1d8", multiplyOnCrit: true }],
      target: makeTarget({ touchAc: 10 }),
      rng: createSequenceRng([2]),
    });
    expect(pistolMisfire.firearmBecameBroken).toBe(true);
    expect(pistolMisfire.attacks[0]!.hitStatus).toBe("miss");

    // Scatter Cone: -2 attack, NO crits on Nat 20, misfires ONLY if ALL targets misfire!
    const scatterPartial = resolveScatterConeAttack({
      baseInput: {
        actionName: "Blunderbuss",
        attackKind: "ranged-touch",
        baseAttackBonus: 8,
        damageInstances: [{ id: "s", label: "Blunderbuss", damageType: "bludgeoning", category: "weapon-base", fixedAmount: 6, multiplyOnCrit: true }],
      },
      targets: [makeTarget({ tokenId: "t1", touchAc: 10 }), makeTarget({ tokenId: "t2", touchAc: 10 })],
      firearmSpec: { era: "early", baseMisfire: 2, isScatter: true },
      rng: createSequenceRng([20, 1]), // t1 Nat 20 (NO crit!), t2 Nat 1 -> NOT all misfired!
    });
    expect(scatterPartial.allMisfired).toBe(false);
    expect(scatterPartial.perTargetResults[0]!.attacks[0]!.hitStatus).toBe("hit"); // NOT critical-hit!
    expect(scatterPartial.perTargetResults[0]!.attacks[0]!.attackBonus).toBe(6); // 8 - 2 scatter

    const scatterAllMisfire = resolveScatterConeAttack({
      baseInput: {
        actionName: "Blunderbuss",
        attackKind: "ranged-touch",
        baseAttackBonus: 8,
        damageInstances: [{ id: "s", label: "Blunderbuss", damageType: "bludgeoning", category: "weapon-base", fixedAmount: 6, multiplyOnCrit: true }],
      },
      targets: [makeTarget({ tokenId: "t1", touchAc: 10 }), makeTarget({ tokenId: "t2", touchAc: 10 })],
      firearmSpec: { era: "early", baseMisfire: 2, isScatter: true },
      rng: createSequenceRng([1, 2]), // BOTH <= 2 -> misfires!
    });
    expect(scatterAllMisfire.allMisfired).toBe(true);
    expect(scatterAllMisfire.misfireResult?.becameBroken).toBe(true);

    // Reload action economy: Early 1H + Rapid Reload + Alchemical Cartridge = free; Early 2H without Musket Master = move
    expect(computeFirearmEffectiveReloadAction({ firearmEra: "early", isTwoHanded: false, hasRapidReload: true, alchemicalCartridge: true })).toBe("free");
    expect(computeFirearmEffectiveReloadAction({ firearmEra: "early", isTwoHanded: true, hasRapidReload: true, alchemicalCartridge: true, hasMusketMaster: false })).toBe("move");
    expect(computeFirearmEffectiveReloadAction({ firearmEra: "early", isTwoHanded: true, hasRapidReload: true, alchemicalCartridge: true, hasMusketMaster: true })).toBe("free");

    // Auto-target max range for Early Firearm is 5x (not 10x!)
    const pistolStrike = buildUnifiedStrikes(
      { bab: 5, abilityMods: { str: 0, dex: 3, con: 0, int: 0, wis: 0, cha: 0 } },
      [{ id: "p1", name: "Pistol", type: "weapon", equipped: true, weaponSubtype: "1h", properties: ["fir"], rangeIncrementFt: 20, damageDice: "1d8", damageTypes: ["piercing"] }],
      { includeUnarmed: false },
    )[0]!;
    const attackerTok = { id: "a1", name: "Gunslinger", x: 0, y: 0, document: { width: 1, height: 1, disposition: 1, hidden: false }, actor: { id: "act1", items: [], system: {} } };
    const farTargetTok = { id: "t1", name: "Bandit", x: 1200, y: 0, document: { width: 1, height: 1, disposition: -1, hidden: false }, actor: { id: "act2", items: [], system: {} } }; // 60 ft = 3 inc? Wait: 1200px / 100px * 5ft = 60ft; let's test 120ft (6 increments > 5x 20ft=100ft!)
    const veryFarTargetTok = { id: "t2", name: "Far Bandit", x: 2400, y: 0, document: { width: 1, height: 1, disposition: -1, hidden: false }, actor: { id: "act3", items: [], system: {} } }; // 120 ft (> 100 ft 5x cap!)
    const sit = evaluateLiveTacticalSituation({
      actor: attackerTok.actor,
      strike: pistolStrike,
      canvasObj: { grid: { size: 100, distance: 5 }, tokens: { controlled: [attackerTok], placeables: [attackerTok, veryFarTargetTok] } },
      userObj: { targets: new Set(), isGM: true },
    });
    expect(sit.hasTargetToken).toBe(false); // 120 ft exceeds 5x 20 ft = 100 ft early firearm cap!
    expect(farTargetTok.id).toBe("t1");
  });

  it("splits Alchemist Bomb base 1d6+Int (multiplies on crit) vs bonus (X-1)d6 (non-multiplied) and emits hit-splash / 1d8 miss-scatter (#24.10)", () => {
    const alchemist: StrikeActorState = {
      actorId: "alch-5",
      bab: 3,
      level: 5,
      classes: { alchemist: 5 },
      abilityMods: { str: 0, dex: 3, con: 2, int: 4, wis: 0, cha: 0 },
    };
    const bombItem: StrikeItemInput = {
      id: "bomb",
      name: "Alchemist's Bomb",
      type: "attack",
      subType: "misc",
      weaponSubtype: "splash",
      isSplash: true,
      isBomb: true,
      damageDice: "3d6",
      damageTypes: ["fire"],
      rangeIncrementFt: 20,
    };
    const bombStrike = buildUnifiedStrikes(alchemist, [bombItem], { includeUnarmed: false })[0]!;
    expect(bombStrike.damageParts).toHaveLength(2);
    expect(bombStrike.damageParts[0]!.dice).toBe("1d6");
    expect(bombStrike.damageParts[0]!.flat).toBe(4);
    expect(bombStrike.damageParts[0]!.multiplyOnCrit).toBe(true);
    expect(bombStrike.damageParts[1]!.dice).toBe("2d6");
    expect(bombStrike.damageParts[1]!.multiplyOnCrit).toBe(false);
    expect(bombStrike.splashSpec).toEqual({
      splashDamage: 5, // 1 + Int 4
      splashDamageType: "fire",
      saveDcFormula: "10 + floor(@classes.alchemist.level / 2) + @abilities.int.mod",
      saveDc: 16, // 10 + floor(5/2)=2 + 4 = 16
      radiusFt: 5,
    });

    // Confirmed crit on Bomb: base 1d6+4 multiplies x2 (2 rolls + 8), bonus 2d6 does NOT multiply!
    const critBomb = resolveAction({
      actionName: "Alchemist's Bomb",
      attackKind: "ranged-touch",
      baseAttackBonus: 6,
      critThreatMin: 20,
      critMultiplier: 2,
      damageInstances: strikeDamagePartsToInstances(bombStrike.damageParts),
      splashSpec: bombStrike.splashSpec!,
      target: makeTarget({ touchAc: 10 }),
      // d20=20 (threat), confirm=15 (confirmed), base roll1=5, base crit roll2=4, bonus 2d6=[3, 2]
      rng: createSequenceRng([20, 15, 5, 4, 3, 2]),
    });
    expect(critBomb.attacks[0]!.hitStatus).toBe("critical-hit");
    // (5+4) + (4+4) + (3+2) = 9 + 8 + 5 = 22 (NOT 2*(5+3+2+4)=28!)
    expect(critBomb.totalFinalHpDamage).toBe(22);
    expect(critBomb.attacks[0]!.splashOutcome?.kind).toBe("hit-splash");
    expect(critBomb.attacks[0]!.splashOutcome?.saveDc).toBe(16);

    // Miss on Bomb: 1d8 miss-scatter!
    const missBomb = resolveAction({
      actionName: "Alchemist's Bomb",
      attackKind: "ranged-touch",
      baseAttackBonus: 6,
      damageInstances: strikeDamagePartsToInstances(bombStrike.damageParts),
      splashSpec: { ...bombStrike.splashSpec!, rangeIncrementsThrown: 2 },
      target: makeTarget({ touchAc: 20 }),
      rng: createSequenceRng([3, 6]), // d20=3 miss, 1d8=6 scatter direction
    });
    expect(missBomb.attacks[0]!.splashOutcome?.kind).toBe("miss-scatter");
    expect(missBomb.attacks[0]!.splashOutcome?.scatterDirection).toBe(6);
    expect(missBomb.attacks[0]!.splashOutcome?.scatterSquares).toBe(2);
  });

  it("synthesizes Foundry Critical Focus + Improved Critical, blocks maneuver crits, forwards onCritConditions, preserves broken confirmBonus, deduplicates CriticalSpec, wires Lance Charge multiplier, and fixes P2 items", () => {
    // 1. Foundry Critical Focus (+4) & Improved Critical (Scimitar) + Fighting Defensively 3+ Acrobatics (+3 dodge AC)
    const fighterActor = {
      id: "f-crit",
      name: "Crit Fighter",
      system: {
        abilities: { str: { total: 18, mod: 4 }, dex: { total: 12, mod: 1 }, con: { total: 14, mod: 2 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 10 }, ac: { normal: { total: 18 } } },
        details: { level: { value: 10 } },
        skills: { acr: { rank: 3 } },
        traits: { size: "med" },
      },
      items: [
        { id: "w-scim", name: "Scimitar", type: "weapon", system: { equipped: true, carried: true, weaponSubtype: "1h", held: "1h", isProficient: true, properties: { spd: true }, actions: [{ actionType: "mwak", ability: { critRange: 18, critMult: 2 }, damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } }] } },
        { id: "f-cf", name: "Critical Focus", type: "feat", system: {} },
        { id: "f-ic", name: "Improved Critical (Scimitar)", type: "feat", system: {} },
      ],
    };
    const bundle = buildPipelineBundleFromActor(fighterActor, new Set(["self:mode:fighting-defensively"]), {});
    const scim = bundle.unifiedStrikes.find((s) => s.sourceItemId === "w-scim")!;
    expect(scim.critThreatMin).toBe(15); // 18-20 doubled to 15-20!
    expect(scim.critConfirmBonus).toBe(4); // Critical Focus +4!
    expect(scim.hasSpeedWeapon).toBe(true); // P2: properties.has("spd")!
    // P2: +3 dodge AC with 3+ Acrobatics ranks (10 + Dex 1 + Fighting Defensively 3 = 14)!
    expect(bundle.preparedActor.stage4.derived.ac.normal).toBe(14);
    const fdRules3 = synthesizeActorStanceRules([], new Set(["self:mode:fighting-defensively"]), {}, {}, fighterActor);
    expect(fdRules3.find((r) => r.sourceTag === "stance:fighting-defensively:ac")?.value).toBe(3);
    const fdRules0 = synthesizeActorStanceRules([], new Set(["self:mode:fighting-defensively"]), {}, {}, { system: { skills: { acr: { rank: 2 } } } });
    expect(fdRules0.find((r) => r.sourceTag === "stance:fighting-defensively:ac")?.value).toBe(2);

    // 2. Broken weapon preserves Critical Focus (+4) while clamping 20/x2, AND forwards onCritConditions!
    const brokenScim = buildUnifiedStrikes(
      { bab: 10, abilityMods: { str: 4, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } },
      [{
        id: "w-brk",
        name: "Broken Scimitar",
        type: "weapon",
        equipped: true,
        broken: true,
        critRange: 18,
        critMultiplier: 3,
        damageDice: "1d6",
        damageTypes: ["slashing"],
        rules: [
          { key: "CriticalSpec", selector: "attack", confirmBonus: 4, sourceTag: "feat:critical-focus", label: "Critical Focus" },
          { key: "CriticalSpec", selector: "all-attacks", confirmBonus: 4, sourceTag: "feat:critical-focus", label: "Critical Focus Duplicate" },
          { key: "CriticalSpec", selector: "attack", onCritApplyCondition: { conditionId: "staggered", duration: "1d4+1 rounds", save: { type: "fort", dc: "20" } } },
        ],
      }],
      { includeUnarmed: false },
    )[0]!;
    expect(brokenScim.critThreatMin).toBe(20);
    expect(brokenScim.critMultiplier).toBe(2);
    expect(brokenScim.critConfirmBonus).toBe(4); // preserved & deduplicated via BonusLedger!
    expect(brokenScim.onCritConditions).toHaveLength(1);
    expect(brokenScim.onCritConditions![0]!.conditionId).toBe("staggered");

    // 3. Keen ignored on pure bludgeoning weapon (Heavy Mace)
    const keenMace = buildUnifiedStrikes(
      { bab: 5, abilityMods: { str: 3, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } },
      [{ id: "mace", name: "Keen Heavy Mace", type: "weapon", equipped: true, keen: true, critRange: 20, critMultiplier: 2, damageDice: "1d8", damageTypes: ["bludgeoning"] }],
      { includeUnarmed: false },
    )[0]!;
    expect(keenMace.critThreatMin).toBe(20);

    // 4. Negative Str with damageAbilityMult === 0 yields 0 (not negative Str!)
    const zeroMult = buildUnifiedStrikes(
      { bab: 5, abilityMods: { str: -3, dex: 3, con: 0, int: 0, wis: 0, cha: 0 } },
      [{ id: "ray", name: "Ray", type: "attack", subType: "misc", weaponSubtype: "ranged", damageAbilityOverride: "str", damageAbilityMult: 0, damageDice: "2d6", damageTypes: ["fire"] }],
      { includeUnarmed: false },
    )[0]!;
    expect(zeroMult.breakdown.damageTotal).toBe(0);

    // 5. Combat Maneuver rolling Nat 20 NEVER threatens a critical hit!
    const tripNat20 = resolveAction({
      actionName: "Trip",
      attackKind: "maneuver",
      maneuverType: "trip",
      baseAttackBonus: 10,
      damageInstances: [],
      onCritConditions: [{ conditionId: "blinded" }],
      target: makeTarget({ cmd: 20 }),
      rng: createSequenceRng([20]),
    });
    expect(tripNat20.attacks[0]!.hitStatus).toBe("hit");
    expect(tripNat20.attacks[0]!.critConfirm).toBeNull();
    expect(tripNat20.triggeredConditions).toEqual([]);

    // 6. Mounted Lance + Spirited Charge additive multiplier (x2 + x2 = x3 normal; + x3 crit = x5!) + Crit Confirm math audit!
    const lanceCrit = resolveAction({
      actionName: "Spirited Lance Charge",
      attackKind: "melee",
      baseAttackBonus: 10,
      critThreatMin: 20,
      critMultiplier: 3,
      critConfirmBonus: 4,
      extraDamageMultipliers: [2, 2],
      damageInstances: [{ id: "l", label: "Lance", damageType: "piercing", category: "weapon-base", fixedAmount: 10, multiplyOnCrit: true }],
      target: makeTarget({ ac: 18 }),
      rng: createSequenceRng([20, 12]), // confirm: 12 + 10 + 4 = 26
    });
    expect(lanceCrit.attacks[0]!.hitStatus).toBe("critical-hit");
    expect(lanceCrit.totalFinalHpDamage).toBe(50); // x5 additive multiplier!
    const card = buildAttackChatCardContext(lanceCrit, { isGM: true });
    expect(card.details.attackRollLines.some((line) => line.includes("d20(12) +10 +4 confirm = 26"))).toBe(true);

    // 7. CriticalSpec selector accepts "attack" and "all-attacks"
    const evalCrit = evaluateCriticalSpec(
      [{ key: "CriticalSpec", selector: "all-attacks", confirmBonus: 4, sourceTag: "feat:cf" }],
      19,
      2,
      { options: new Set(), values: new Map() },
      {},
      { selectorFilter: "melee-attack" },
    );
    expect(evalCrit.confirmBonus).toBe(4);
  });

  it("enforces Alignment-Subtype DR bypass (#26.1), Holy target alignment gate (#24.20), and Elemental subtype flanking immunity (#24.4)", () => {
    // Bearded Devil: DR 5/good or silver, subtypes: evil, lawful
    const devilActor = {
      id: "devil-1",
      name: "Bearded Devil",
      system: {
        abilities: { str: { total: 19, mod: 4 }, dex: { total: 15, mod: 2 }, con: { total: 19, mod: 4 }, int: { total: 6, mod: -2 }, wis: { total: 12, mod: 1 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 6 }, ac: { normal: { total: 19 } } },
        details: { level: { value: 6 } },
        traits: {
          size: "med",
          dr: { value: [{ amount: 5, types: ["good", "silver"] }] },
          creatureTypes: { value: ["outsider"] },
          creatureSubtypes: { value: ["devil", "evil", "extraplanar", "lawful"] },
        },
      },
      items: [
        { id: "w-glaive", name: "Glaive", type: "weapon", system: { equipped: true, carried: true, weaponSubtype: "2h", held: "2h", isProficient: true, actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d10", types: ["slashing"] }] } }] } },
        { id: "n-claw", name: "2 Claws", type: "attack", system: { subType: "natural", actions: [{ actionType: "mwak", damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } }] } },
      ],
    };
    const bundle = buildPipelineBundleFromActor(devilActor, new Set(), {});
    const glaive = bundle.unifiedStrikes.find((s) => s.sourceItemId === "w-glaive")!;
    const claw = bundle.unifiedStrikes.find((s) => s.sourceItemId === "n-claw")!;

    // BOTH wielded Glaive and natural Claws bypass DR/evil & DR/lawful, and NEVER bypass DR/good!
    expect(glaive.drBypassTraits).toContain("evil");
    expect(glaive.drBypassTraits).toContain("lawful");
    expect(glaive.drBypassTraits).not.toContain("good");
    expect(claw.drBypassTraits).toContain("evil");
    expect(claw.drBypassTraits).toContain("lawful");
    expect(claw.drBypassTraits).not.toContain("good");

    // Holy sword deals +2d6 vs Evil Demon, and DOES NOT deal +2d6 vs Good Angel!
    const holySword: StrikeItemInput = {
      id: "hs",
      name: "+1 Holy Longsword",
      type: "weapon",
      equipped: true,
      enh: 1,
      specialQualities: ["holy"],
      damageDice: "1d8",
      damageTypes: ["slashing"],
    };
    const paladin: StrikeActorState = { bab: 6, abilityMods: { str: 3, dex: 0, con: 0, int: 0, wis: 0, cha: 0 } };
    const holyStrike = buildUnifiedStrikes(paladin, [holySword], { includeUnarmed: false })[0]!;
    const holyInstances = strikeDamagePartsToInstances(holyStrike.damageParts);

    const vsEvil = resolveAction({
      actionName: "Holy Longsword",
      attackKind: "melee",
      baseAttackBonus: 10,
      damageInstances: holyInstances,
      target: makeTarget({ ac: 10, rollOptions: ["target:alignment:known", "target:alignment:evil"] }),
      rng: createSequenceRng([15, 4, 6, 5]), // 1d8=4 + flat 4 = 8; Holy 2d6=6+5=11 => 19
    });
    expect(vsEvil.totalFinalHpDamage).toBe(19);

    const vsGood = resolveAction({
      actionName: "Holy Longsword",
      attackKind: "melee",
      baseAttackBonus: 10,
      damageInstances: holyInstances,
      target: makeTarget({ ac: 10, rollOptions: ["target:alignment:known", "target:alignment:good"] }),
      rng: createSequenceRng([15, 4]), // 1d8=4 + flat 4 = 8 (NO Holy +2d6!)
    });
    expect(vsGood.totalFinalHpDamage).toBe(8);

    // Fire Elemental (creatureType: outsider, creatureSubtype: elemental) cannot be flanked!
    const fireElemTok = {
      id: "elem-1",
      name: "Fire Elemental",
      x: 0,
      y: 0,
      document: { width: 1, height: 1, disposition: -1 },
      actor: {
        id: "elem-actor",
        items: [{ id: "r1", type: "race", system: { creatureTypes: "outsider", creatureSubtypes: "elemental, fire" } }],
        system: { traits: { size: "med" } },
      },
    };
    const tacticalElem = adaptFoundryTokenToTactical(fireElemTok, 100);
    expect(tacticalElem?.cannotBeFlanked).toBe(true);
  });

  it("executes Combined Natural Full Attack through executeCombinedRoutineRoll into a single chat card", async () => {
    const lionActor = {
      id: "lion-1",
      name: "Dire Lion",
      isOwner: true,
      system: {
        abilities: { str: { total: 25, mod: 7 }, dex: { total: 15, mod: 2 }, con: { total: 17, mod: 3 }, int: { total: 2, mod: -4 }, wis: { total: 12, mod: 1 }, cha: { total: 10, mod: 0 } },
        attributes: { bab: { total: 7 }, ac: { normal: { total: 15 } } },
        details: { level: { value: 10 } },
        traits: { size: "lg" },
      },
      items: [
        { id: "n-bite", name: "Bite", type: "attack", system: { subType: "natural", actions: [{ actionType: "mwak", naturalAttack: { primary: true }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } }] } },
        { id: "n-claws", name: "2 Claws", type: "attack", system: { subType: "natural", actions: [{ actionType: "mwak", naturalAttack: { primary: true }, damage: { parts: [{ formula: "1d6", types: ["slashing"] }] } }] } },
      ],
    };
    const bundle = buildPipelineBundleFromActor(lionActor, new Set(), {});
    expect(bundle.naturalRoutine).not.toBeNull();
    expect(bundle.naturalRoutine!.routineSlots).toHaveLength(3);

    const preview = computeCombinedRoutinePreview({
      routine: bundle.naturalRoutine,
      tactical: makeUntargetedTactical(),
      formState: buildDefaultAttackFormState(makeUntargetedTactical(), bundle.naturalRoutine!.primaryStrike, lionActor, new Set()),
      actor: lionActor,
    });
    expect(preview.previewChips).toHaveLength(3);

    const createdMsgs: unknown[] = [];
    const origChat = (globalThis as Record<string, unknown>).ChatMessage;
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origUi = (globalThis as Record<string, unknown>).ui;
    const origConfig = (globalThis as Record<string, unknown>).CONFIG;
    (globalThis as Record<string, unknown>).CONFIG = { Dice: { randomUniform: () => 0.7 } };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    (globalThis as Record<string, unknown>).foundry = { applications: { handlebars: { renderTemplate: vi.fn(async () => "<article/>") } } };
    (globalThis as Record<string, unknown>).ChatMessage = {
      create: vi.fn(async (d: unknown) => {
        createdMsgs.push(d);
        return { id: "msg-comb-1", ...(d as object) };
      }),
      getSpeaker: () => ({ alias: "Dire Lion" }),
      applyMode: vi.fn(),
    };
    try {
      const res = await executeCombinedRoutineRoll({
        actor: lionActor,
        routine: bundle.naturalRoutine,
        tactical: makeUntargetedTactical(),
        formState: buildDefaultAttackFormState(makeUntargetedTactical(), bundle.naturalRoutine!.primaryStrike, lionActor, new Set()),
        isGM: true,
        gmPrivacyMode: false,
      });
      expect(res.resolution!.attacks).toHaveLength(3);
      expect(createdMsgs).toHaveLength(1);
    }
    finally {
      (globalThis as Record<string, unknown>).ChatMessage = origChat;
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).ui = origUi;
      (globalThis as Record<string, unknown>).CONFIG = origConfig;
    }
  });

  it("rebuilds strikes with effectiveStances in AltAttackDialogPF so paused Rapid Shot + Manyshot never bake into a Single Attack (#24.1)", async () => {
    const origFoundry = (globalThis as Record<string, unknown>).foundry;
    const origUi = (globalThis as Record<string, unknown>).ui;
    (globalThis as Record<string, unknown>).foundry = {
      applications: {
        api: {
          ApplicationV2: class {
            constructor() {}
            render() { return Promise.resolve(this); }
            close() { return Promise.resolve(this); }
          },
          HandlebarsApplicationMixin: (Base: new (...args: unknown[]) => unknown) => Base,
        },
      },
    };
    (globalThis as Record<string, unknown>).ui = { notifications: { info: vi.fn(), warn: vi.fn() } };
    try {
      // @ts-expect-error untyped Foundry ApplicationV2 .mjs dialog module
      const { AltAttackDialogPF } = await import("../../module/applications/actor/alt-attack-dialog.mjs");
      const archer = {
        id: "archer-1",
        name: "Archer",
        isOwner: true,
        statuses: new Set<string>(),
        getFlag: () => undefined,
        system: {
          abilities: { str: { total: 14, mod: 2 }, dex: { total: 18, mod: 4 }, con: { total: 12, mod: 1 }, int: { total: 10, mod: 0 }, wis: { total: 10, mod: 0 }, cha: { total: 10, mod: 0 } },
          attributes: { bab: { total: 8 }, ac: { normal: { total: 16 } } },
          details: { level: { value: 8 } },
          traits: { size: "med" },
        },
        items: [
          {
            id: "bow-1",
            name: "Composite Longbow",
            type: "weapon",
            system: {
              equipped: true,
              carried: true,
              weaponSubtype: "ranged",
              held: "2h",
              isProficient: true,
              weaponGroups: { total: ["bows"], value: ["bows"] },
              actions: [{ actionType: "rwak", range: { value: 110 }, damage: { parts: [{ formula: "1d8", types: ["piercing"] }] } }],
            },
          },
          { id: "f-rs", name: "Rapid Shot", type: "feat", system: {} },
          { id: "f-ms", name: "Manyshot", type: "feat", system: {} },
        ],
      };

      const dlg = new AltAttackDialogPF({
        actor: archer,
        strikeId: "strike:bow-1",
        mode: "single",
        attackIndex: 0,
        activeStances: new Set(["self:mode:rapid-shot", "self:mode:manyshot"]),
        gripOverrides: {},
      });
      const ctx = await (dlg as unknown as { _prepareContext: () => Promise<Record<string, any>> })._prepareContext();
      // BAB 8 + Dex 4 = +12 (NO -2 Rapid Shot penalty, NO 2x Manyshot arrows on Single Attack!)
      expect(ctx.preview.previewChips).toHaveLength(1);
      expect(ctx.preview.previewChips[0].totalBonus).toBe(12);
      expect(ctx.preview.previewChips[0].manyshot).toBeFalsy();
      expect(ctx.strike.manyshotFirstStrike).toBe(false);
    }
    finally {
      (globalThis as Record<string, unknown>).foundry = origFoundry;
      (globalThis as Record<string, unknown>).ui = origUi;
    }
  });
});
