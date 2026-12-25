/**
 * Wave 3A Regression & Boundary Suite — DR, ER, Vulnerability, Clustered Shots,
 * Target Defenses & ApplyDamage RAW Fixes.
 *
 * Covers every negative trap and positive boundary across:
 * 1. `module/engine/resistance-dr.ts` (#5.12, #5.19, #26.1)
 * 2. `module/rules/elements/resistance-dr.ts` (#18.6, #18.8, #18.10, #18.16)
 * 3. `module/combat-next/target-defense-adapter.ts` (#18.5, #18.7, #18.8, #18.10, #24.4)
 * 4. `module/combat-next/damage-pipeline.ts` (#18.8, #18.9, #18.16, #24.12)
 * 5. `module/combat-next/hp-adjustment.ts` & `module/applications/apply-damage.mjs` (#18.11, #18.13, #18.15, #18.16)
 *
 * Provenance: original_book_verified = false.
 */

import { describe, expect, it } from "vitest";

import {
  computeEffectiveBypassTraits,
  resolveDamage,
  resolveSaveDamageMultiplier,
} from "../../module/engine/resistance-dr";
import {
  evaluateResistanceDR,
  expandEffectiveAttackTraits,
  resolveIncomingDamage,
} from "../../module/rules/elements/resistance-dr";
import {
  buildSpellTargetInputFromToken,
  buildTargetCombatProfileFromToken,
  extractActorDefenses,
} from "../../module/combat-next/target-defense-adapter";
import {
  createSequenceRng,
  resolveClusteredDamagePipeline,
  resolveDamagePipeline,
} from "../../module/combat-next/damage-pipeline";
import {
  formatTrackedHpAuditCard,
  previewTrackedHpAdjustment,
  type HpAdjustmentActorSnapshot,
} from "../../module/combat-next/hp-adjustment";
import type { ResistanceDRRule, RollContext } from "../../module/engine/types";
import { installFoundryModuleShims } from "../invariants/_foundry-stub";

const EMPTY_CTX: RollContext = {
  options: new Set(),
  values: new Map(),
};

describe("Wave 3A — 1. Engine resistance-dr.ts RAW Fixes (#5.12, #5.19, #26.1)", () => {
  it("unifies part.traits and part.partTraits for regeneration suppression and per-part DR bypass", () => {
    // part.traits suppresses regeneration even when attack.traits is empty
    const holySpell = resolveDamage(
      {
        parts: [{ amount: 15, damageType: "untyped", traits: ["good"] }],
        isSpell: true,
      },
      { regeneration: { amount: 5, suppressedBy: ["good"] } },
    );
    expect(holySpell.regenerationSuppressed).toBe(true);
    expect(holySpell.regenerationSuppressedBy).toEqual(["good"]);

    // Single silver arrow via partTraits bypasses DR 10/silver
    const silverArrow = resolveDamage(
      {
        parts: [{ amount: 14, damageType: "piercing", partTraits: ["silver"] }],
      },
      { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["alchemicalSilver"] }] },
    );
    expect(silverArrow.drBypassed).toBe(true);
    expect(silverArrow.drApplied).toBe(0);
    expect(silverArrow.finalHpDamage).toBe(14);
  });

  it("evaluates DR per distinct physical trait group (Clustered Shots B+S trap vs mixed silver/mundane)", () => {
    // Negative trap: 1 bludgeoning + 1 slashing arrow MUST NOT falsely bypass DR 10/bludgeoning and slashing
    const mixedBS = resolveDamage(
      {
        parts: [
          { amount: 12, damageType: "bludgeoning" },
          { amount: 12, damageType: "slashing" },
        ],
      },
      { dr: [{ value: 10, bypassLogic: "and", bypassTraits: ["bludgeoning", "slashing"] }] },
    );
    expect(mixedBS.drBypassed).toBe(false);
    expect(mixedBS.drApplied).toBe(10);
    expect(mixedBS.finalHpDamage).toBe(14);
    expect(computeEffectiveBypassTraits({
      parts: [
        { amount: 12, damageType: "bludgeoning" },
        { amount: 12, damageType: "slashing" },
      ],
    }).has("bludgeoning")).toBe(false);

    // Positive boundary: 1 silver arrow + 1 mundane arrow vs DR 10/silver -> silver deals full, mundane blocked
    const mixedSilver = resolveDamage(
      {
        parts: [
          { amount: 10, damageType: "piercing", partTraits: ["silver"] },
          { amount: 8, damageType: "piercing", partTraits: [] },
        ],
      },
      { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["alchemicalSilver"] }] },
    );
    expect(mixedSilver.drApplied).toBe(8);
    expect(mixedSilver.finalHpDamage).toBe(10);
  });

  it("splits DR-bypass inheritance (magic/epic natural ONLY) from alignment-subtype bypass (natural + wielded)", () => {
    // Negative trap: Bearded Devil with DR 5/good or silver MUST NOT bypass DR/good with its claws!
    const devilClawVsGoodDr = resolveDamage(
      {
        parts: [{ amount: 12, damageType: "slashing" }],
        isNaturalAttack: true,
        attackerDrTraits: ["good", "alchemicalSilver"],
        attackerAlignmentSubtypes: ["evil", "lawful"],
      },
      { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["good"] }] },
    );
    expect(devilClawVsGoodDr.drBypassed).toBe(false);
    expect(devilClawVsGoodDr.drApplied).toBe(10);
    expect(devilClawVsGoodDr.finalHpDamage).toBe(2);

    // Positive boundary: Bearded Devil's evil/lawful subtypes bypass DR/evil and DR/lawful on BOTH claws and wielded glaive!
    const devilClawVsEvilDr = resolveDamage(
      {
        parts: [{ amount: 12, damageType: "slashing" }],
        isNaturalAttack: true,
        attackerAlignmentSubtypes: ["evil", "lawful"],
      },
      { dr: [{ value: 10, bypassLogic: "and", bypassTraits: ["evil", "lawful"] }] },
    );
    expect(devilClawVsEvilDr.drBypassed).toBe(true);
    expect(devilClawVsEvilDr.finalHpDamage).toBe(12);

    const devilGlaiveVsEvilDr = resolveDamage(
      {
        parts: [{ amount: 14, damageType: "slashing" }],
        isNaturalAttack: false,
        isWeaponAttack: true,
        attackerAlignmentSubtypes: ["evil", "lawful"],
      },
      { dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["evil"] }] },
    );
    expect(devilGlaiveVsEvilDr.drBypassed).toBe(true);
    expect(devilGlaiveVsEvilDr.finalHpDamage).toBe(14);

    // Positive boundary: DR/epic on natural attacks inherits epic (but NOT on wielded weapons!)
    const epicNatural = computeEffectiveBypassTraits({
      parts: [{ amount: 10, damageType: "slashing" }],
      isNaturalAttack: true,
      attackerDrTraits: ["magic", "epic", "good"],
    });
    expect(epicNatural.has("magic")).toBe(true);
    expect(epicNatural.has("epic")).toBe(true);
    expect(epicNatural.has("good")).toBe(false);

    const epicWielded = computeEffectiveBypassTraits({
      parts: [{ amount: 10, damageType: "slashing" }],
      isNaturalAttack: false,
      attackerDrTraits: ["magic", "epic"],
    });
    expect(epicWielded.has("magic")).toBe(false);
    expect(epicWielded.has("epic")).toBe(false);
  });

  it("restricts Adamantine hardness bypass strictly to physical parts (fire rider still reduced by Hardness)", () => {
    // +1 Flaming Adamantine Longsword (12 slashing + 6 fire) vs object with Hardness 10:
    // Slashing 12 bypasses Hardness 10 -> 12; Fire 6 halved by object to 3, then reduced by Hardness 10 -> 0. Total = 12!
    const flamingAdamantine = resolveDamage(
      {
        parts: [
          { amount: 12, damageType: "slashing" },
          { amount: 6, damageType: "fire" },
        ],
        enhancementBonus: 1,
        isActualAdamantine: true,
      },
      { isObject: true, hardness: 10 },
    );
    expect(flamingAdamantine.hardnessBypassedByAdamantine).toBe(true);
    expect(flamingAdamantine.hardnessApplied).toBe(3);
    expect(flamingAdamantine.finalHpDamage).toBe(12);
  });

  it("enforces incorporeal isChannelEnergy, omitted isMagical non-spells, Tiny-swarm afterIncorporeal, and energy affinity polarity", () => {
    // Cure/Inflict spell (no isChannelEnergy) halves to 50% vs incorporeal
    const cureSpell = resolveDamage(
      { parts: [{ amount: 20, damageType: "positive" }], isSpell: true },
      { incorporeal: true, isUndead: true },
    );
    expect(cureSpell.finalHpDamage).toBe(10);

    // Channel Energy (isChannelEnergy: true) deals 100% vs incorporeal
    const channelEnergy = resolveDamage(
      { parts: [{ amount: 20, damageType: "positive" }], isSpellOrSupernatural: true, isChannelEnergy: true },
      { incorporeal: true, isUndead: true },
    );
    expect(channelEnergy.finalHpDamage).toBe(20);

    // Omitted isMagical on non-spell Alchemist's Fire deals 0 vs incorporeal
    const alchFire = resolveDamage(
      { parts: [{ amount: 8, damageType: "fire" }] },
      { incorporeal: true },
    );
    expect(alchFire.finalHpDamage).toBe(0);

    // Tiny-swarm weapon halving does NOT overwrite afterIncorporeal
    const swordVsTinySwarm = resolveDamage(
      { parts: [{ amount: 14, damageType: "slashing" }], isWeaponAttack: true },
      { swarmSize: "tiny" },
    );
    expect(swordVsTinySwarm.finalHpDamage).toBe(7);
    expect(swordVsTinySwarm.partBreakdowns[0]?.afterIncorporeal).toBe(14);
    expect(swordVsTinySwarm.partBreakdowns[0]?.afterSwarmWeapon).toBe(7);

    // Dhampir (negativeEnergyAffinity) heals from negative energy and takes damage from positive
    const dhampirNeg = resolveDamage(
      { parts: [{ amount: 18, damageType: "negative" }], isSpell: true },
      { negativeEnergyAffinity: true },
    );
    expect(dhampirNeg.finalHpDamage).toBe(0);
    expect(dhampirNeg.healedAmount).toBe(18);
    expect(dhampirNeg.healedUndead).toBe(false);

    const dhampirPos = resolveDamage(
      { parts: [{ amount: 18, damageType: "positive" }], isSpell: true },
      { negativeEnergyAffinity: true },
    );
    expect(dhampirPos.finalHpDamage).toBe(18);
    expect(dhampirPos.healedAmount).toBe(0);

    // Construct immune to positive/negative energy polarity (CegarHardening.lean:626)
    const golemPos = resolveDamage(
      { parts: [{ amount: 20, damageType: "positive" }], isSpell: true },
      { constructImmune: true },
    );
    expect(golemPos.finalHpDamage).toBe(0);
    expect(golemPos.healedAmount).toBe(0);

    const golemNeg = resolveDamage(
      { parts: [{ amount: 20, damageType: "negative" }], isSpell: true },
      { creatureTypes: ["construct"] },
    );
    expect(golemNeg.finalHpDamage).toBe(0);
    expect(golemNeg.healedAmount).toBe(0);
  });

  it("gates ranged object halving to !isSpellOrSupernatural, prefers unlimited DR on ties, isolates stackExplicit from Stoneskin, separates Supernatural strikes from isSpell, and guards NaN", () => {
    // Disintegrate (ranged spell) is NOT halved as a ranged weapon against objects
    const disintegrate = resolveDamage(
      { parts: [{ amount: 40, damageType: "untyped" }], isRanged: true, isSpellOrSupernatural: true },
      { isObject: true, hardness: 8 },
    );
    expect(disintegrate.partBreakdowns[0]?.afterObjectHalving).toBe(40);
    expect(disintegrate.finalHpDamage).toBe(32);

    // Longbow (ranged weapon) IS halved against objects
    const arrowVsDoor = resolveDamage(
      { parts: [{ amount: 20, damageType: "piercing" }], isRanged: true, isWeaponAttack: true },
      { isObject: true, hardness: 5 },
    );
    expect(arrowVsDoor.partBreakdowns[0]?.afterObjectHalving).toBe(10);
    expect(arrowVsDoor.finalHpDamage).toBe(5);

    // Equal-value DR tie: unlimited DR 10/— wins over Stoneskin DR 10/adamantine regardless of array order
    const stoneskinFirst = resolveDamage(
      { parts: [{ amount: 20, damageType: "slashing" }] },
      {
        dr: [
          { id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 100, sourceLabel: "Stoneskin" },
          { id: "perm", value: 10, bypassLogic: "none", bypassTraits: [], sourceLabel: "Permanent DR 10/—" },
        ],
      },
    );
    expect(stoneskinFirst.drApplied).toBe(10);
    expect(stoneskinFirst.poolUpdates).toHaveLength(0);
    expect(stoneskinFirst.drSourceLabel).toContain("Permanent");

    // stackExplicit DR/— (+1) MUST NOT add onto Stoneskin DR 10/adamantine (stays 10, not 11)
    const barbWithStoneskin = resolveDamage(
      { parts: [{ amount: 20, damageType: "slashing" }] },
      {
        dr: [
          { id: "barb", value: 2, bypassLogic: "none", bypassTraits: [], sourceLabel: "Barbarian DR 2/—" },
          { id: "inc-dr", value: 1, bypassLogic: "none", bypassTraits: [], stackExplicit: true, sourceLabel: "Increased DR" },
          { id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 100, sourceLabel: "Stoneskin" },
        ],
      },
    );
    expect(barbWithStoneskin.drApplied).toBe(10);
    expect(barbWithStoneskin.poolUpdates[0]?.absorbed).toBe(10);

    // When Stoneskin is bypassed by adamantine, Barbarian DR 2/— + Increased DR +1 = 3 applies!
    const barbAdamantineHit = resolveDamage(
      { parts: [{ amount: 20, damageType: "slashing" }], isActualAdamantine: true },
      {
        dr: [
          { id: "barb", value: 2, bypassLogic: "none", bypassTraits: [], sourceLabel: "Barbarian DR 2/—" },
          { id: "inc-dr", value: 1, bypassLogic: "none", bypassTraits: [], stackExplicit: true, sourceLabel: "Increased DR" },
          { id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 100, sourceLabel: "Stoneskin" },
        ],
      },
    );
    expect(barbAdamantineHit.drApplied).toBe(3);
    expect(barbAdamantineHit.finalHpDamage).toBe(17);

    // Finite-pool stackExplicit emits poolUpdates cleanly
    const finiteExplicit = resolveDamage(
      { parts: [{ amount: 12, damageType: "slashing" }] },
      { dr: [{ id: "fin-ex", value: 5, bypassLogic: "none", bypassTraits: [], poolRemaining: 8, stackExplicit: true }] },
    );
    expect(finiteExplicit.drApplied).toBe(5);
    expect(finiteExplicit.poolUpdates).toEqual([
      expect.objectContaining({ id: "fin-ex", absorbed: 5, remainingBefore: 8, remainingAfter: 3 }),
    ]);

    // Supernatural physical strike (isSpell: false or isNaturalAttack: true) is STILL subject to DR
    const suPhysical = resolveDamage(
      { parts: [{ amount: 20, damageType: "bludgeoning" }], isSpellOrSupernatural: true, isSpell: false },
      { dr: [{ value: 10, bypassLogic: "none", bypassTraits: [] }] },
    );
    expect(suPhysical.drApplied).toBe(10);
    expect(suPhysical.finalHpDamage).toBe(10);

    // Actual Adamantine suppresses Regeneration (adamantine) even without "adamantine" in attack.traits
    const adamRegen = resolveDamage(
      { parts: [{ amount: 15, damageType: "slashing" }], isActualAdamantine: true },
      { regeneration: { amount: 5, suppressedBy: ["adamantine"] } },
    );
    expect(adamRegen.regenerationSuppressed).toBe(true);
    expect(adamRegen.regenerationSuppressedBy).toEqual(["adamantine"]);

    // NaN numeric inputs never poison finalHpDamage
    const nanSafe = resolveDamage(
      {
        parts: [{ amount: Number.NaN, damageType: "slashing" }, { amount: 10, damageType: "fire" }],
        enhancementBonus: Number.NaN,
        save: { saveType: "ref", saveEffect: "partial", result: "pass", partialMultiplier: Number.NaN },
      },
      { hardness: Number.NaN },
    );
    expect(Number.isFinite(nanSafe.finalHpDamage)).toBe(true);
    expect(nanSafe.finalHpDamage).toBe(5);
    expect(resolveSaveDamageMultiplier({ saveType: "fort", saveEffect: "partial", result: "pass", partialMultiplier: Number.NaN }).multiplier).toBe(0.5);
  });
});

describe("Wave 3A — 2. Rule Element resistance-dr.ts Fixes (#18.6, #18.8, #18.10, #18.16)", () => {
  it("evaluates add-explicit stacking order-independently for DR, ER, ER pools, and Hardness", () => {
    const drAdd: ResistanceDRRule = { key: "ResistanceDR", kind: "dr", value: 1, stackingMode: "add-explicit", label: "Increased DR" };
    const drBase: ResistanceDRRule = { key: "ResistanceDR", kind: "dr", value: 3, stackingMode: "highest-only", label: "Barbarian DR" };
    const erAdd: ResistanceDRRule = { key: "ResistanceDR", kind: "energy-resistance", energyTypes: ["fire"], value: 5, stackingMode: "add-explicit" };
    const erBase: ResistanceDRRule = { key: "ResistanceDR", kind: "energy-resistance", energyTypes: ["fire"], value: 10, stackingMode: "highest-only" };
    const poolAdd: ResistanceDRRule = { key: "ResistanceDR", id: "prot-fire", kind: "energy-resistance", energyTypes: ["fire"], value: 10, poolMax: 20, stackingMode: "add-explicit" };
    const poolBase: ResistanceDRRule = { key: "ResistanceDR", id: "prot-fire", kind: "energy-resistance", energyTypes: ["fire"], value: 20, poolMax: 60, stackingMode: "highest-only" };
    const hAdd: ResistanceDRRule = { key: "ResistanceDR", kind: "hardness", value: 2, stackingMode: "add-explicit" };
    const hBase: ResistanceDRRule = { key: "ResistanceDR", kind: "hardness", value: 8, stackingMode: "highest-only" };

    const orderA = evaluateResistanceDR([drAdd, drBase, erAdd, erBase, poolAdd, poolBase, hAdd, hBase], EMPTY_CTX, {});
    const orderB = evaluateResistanceDR([drBase, drAdd, erBase, erAdd, poolBase, poolAdd, hBase, hAdd], EMPTY_CTX, {});

    expect(orderA.dr[0]?.value).toBe(4);
    expect(orderB.dr[0]?.value).toBe(4);
    expect(orderA.energyResistance.get("fire")).toBe(15);
    expect(orderB.energyResistance.get("fire")).toBe(15);
    expect(orderA.energyResistancePools?.[0]?.value).toBe(30);
    expect(orderB.energyResistancePools?.[0]?.value).toBe(30);
    expect(orderA.energyResistancePools?.[0]?.poolMax).toBe(80);
    expect(orderB.energyResistancePools?.[0]?.poolMax).toBe(80);
    expect(orderA.hardness).toBe(10);
    expect(orderB.hardness).toBe(10);

    // Pure add-explicit DR emits stackExplicit: true so target-defense-adapter stacks it onto native DR
    const soloAdd = evaluateResistanceDR([drAdd], EMPTY_CTX, {});
    expect(soloAdd.dr[0]?.stackExplicit).toBe(true);
    expect(soloAdd.dr[0]?.value).toBe(1);
  });

  it("forwards all IncomingDamageAttack options and returns regeneration suppression and undead healing from resolveIncomingDamage", () => {
    const trollDef = {
      dr: [{ value: 10, bypassLogic: "or" as const, bypassTraits: ["evil"], poolMax: null, sourceLabel: "DR 10/evil" }],
      energyResistance: new Map<string, number>(),
      hardness: 0,
      damageImmunities: new Set<string>(),
      conditionImmunities: new Set<string>(),
      vulnerabilities: new Set<string>(),
      regeneration: { amount: 5, suppressedBy: ["fire"] },
    };

    const devilHit = resolveIncomingDamage(
      trollDef,
      [
        { amount: 15, damageType: "slashing" },
        { amount: 6, damageType: "fire" },
      ],
      { attackerAlignmentSubtypes: ["evil"], isWeaponAttack: true },
    );
    expect(devilHit.totalDamage).toBe(21);
    expect(devilHit.regenerationSuppressed).toBe(true);
    expect(devilHit.regenerationSuppressedBy).toEqual(["fire"]);

    // Undead negative energy healing returned from resolveIncomingDamage
    const undeadDef = {
      dr: [],
      energyResistance: new Map<string, number>(),
      hardness: 0,
      damageImmunities: new Set<string>(),
      conditionImmunities: new Set<string>(),
      vulnerabilities: new Set<string>(),
      isUndead: true,
    };
    const negHeal = resolveIncomingDamage(undeadDef, [{ amount: 16, damageType: "negative" }], { isSpell: true });
    expect(negHeal.totalDamage).toBe(0);
    expect(negHeal.healedAmount).toBe(16);
    expect(negHeal.healedUndead).toBe(true);

    // expandEffectiveAttackTraits delegates to computeEffectiveBypassTraits
    const traits = expandEffectiveAttackTraits([], "slashing", 0, {
      isActualAdamantine: true,
      isNaturalAttack: true,
      attackerDrTraits: ["magic", "good"],
      attackerAlignmentSubtypes: ["evil"],
    });
    expect(traits.has("adamantine")).toBe(true);
    expect(traits.has("magic")).toBe(true);
    expect(traits.has("evil")).toBe(true);
    expect(traits.has("good")).toBe(false);
  });
});

describe("Wave 3A — 3. target-defense-adapter.ts Fixes (#18.5, #18.7, #18.8, #18.10, #24.4)", () => {
  it("extracts embedded race types/subtypes before immunity checks (Elemental, Ooze, Aeon, Undead/Construct, Dhampir)", () => {
    const fireElemental = {
      id: "act-elem",
      name: "Fire Elemental",
      items: [
        { id: "r1", type: "race", name: "Elemental", system: { creatureTypes: ["outsider"], creatureSubtypes: ["elemental", "fire"] } },
      ],
      system: { traits: {} },
    };
    const elemDefs = extractActorDefenses(fireElemental);
    expect(elemDefs.immuneCritical).toBe(true);
    expect(elemDefs.immunePrecision).toBe(true);

    const oozeFromRace = {
      id: "act-ooze",
      name: "Gelatinous Cube",
      items: [{ id: "r-ooze", type: "race", name: "Ooze", system: { creatureTypes: ["ooze"] } }],
      system: { traits: {} },
    };
    const oozeDefs = extractActorDefenses(oozeFromRace);
    expect(oozeDefs.immuneCritical).toBe(true);
    expect(oozeDefs.immunePrecision).toBe(true);

    const aeon = {
      id: "act-aeon",
      name: "Paracletus",
      system: { traits: { creatureTypes: ["outsider"], creatureSubtypes: ["aeon", "extraplanar"] } },
    };
    expect(extractActorDefenses(aeon).immuneCritical).toBe(true);

    // Undead and Construct auto-gain nonlethal and bleed immunities
    const skeleton = { id: "act-skel", name: "Skeleton", system: { traits: { creatureTypes: ["undead"] } } };
    expect(extractActorDefenses(skeleton).energyImmunity).toContain("nonlethal");
    expect(extractActorDefenses(skeleton).energyImmunity).toContain("bleed");

    const golem = { id: "act-gol", name: "Iron Golem", system: { traits: { creatureTypes: ["construct"] } } };
    expect(extractActorDefenses(golem).energyImmunity).toContain("nonlethal");
    expect(extractActorDefenses(golem).energyImmunity).toContain("bleed");

    // Dhampir extracts negativeEnergyAffinity into buildSpellTargetInputFromToken
    const dhampirToken = {
      id: "tok-dhamp",
      name: "Dhampir",
      actor: {
        id: "act-dhamp",
        name: "Dhampir",
        type: "character",
        items: [{ id: "f-nea", type: "feat", name: "Negative Energy Affinity", system: {} }],
        system: { traits: { creatureTypes: ["humanoid"] } },
      },
    };
    const spellTarget = buildSpellTargetInputFromToken(dhampirToken)!;
    expect(spellTarget.negativeEnergyAffinity).toBe(true);
    expect(spellTarget.defenses?.negativeEnergyAffinity).toBe(true);
  });

  it("matches ONLY exact Shield / Force Shield buffs for incorporealTouchAc (never Shield of Faith/Other/Law)", () => {
    const clericWithShieldOfFaith = {
      id: "tok-cleric",
      name: "Kyra",
      actor: {
        id: "act-kyra",
        name: "Kyra",
        system: { attributes: { ac: { normal: { total: 20 }, touch: { total: 14 }, flatFooted: { total: 18 } } } },
        items: [
          { id: "b1", type: "buff", name: "Shield of Faith", system: { active: true, changes: [{ target: "ac", formula: "2" }] } },
          { id: "b2", type: "buff", name: "Shield Other", system: { active: true, changes: [{ target: "ac", formula: "1" }] } },
          { id: "b3", type: "buff", name: "Shield of Law", system: { active: true, changes: [{ target: "ac", formula: "4" }] } },
        ],
      },
    };
    const clericProfile = buildTargetCombatProfileFromToken(clericWithShieldOfFaith)!;
    expect(clericProfile.ghostTouchArmorBonus).toBe(0);
    expect(clericProfile.incorporealTouchAc).toBe(14);

    const wizardWithShield = {
      id: "tok-wiz",
      name: "Ezren",
      actor: {
        id: "act-ezren",
        name: "Ezren",
        system: { attributes: { ac: { normal: { total: 18 }, touch: { total: 12 }, flatFooted: { total: 16 } } } },
        items: [
          { id: "b-sh", type: "buff", name: "Shield", system: { active: true, changes: [{ target: "sac", formula: "4" }] } },
        ],
      },
    };
    const wizProfile = buildTargetCombatProfileFromToken(wizardWithShield)!;
    expect(wizProfile.ghostTouchArmorBonus).toBe(4);
    expect(wizProfile.incorporealTouchAc).toBe(16);
  });

  it("restricts Stalwart/Evasion detection, honors conds.helpless, merges nextDefenses swarm/regen/stackExplicit, and parses AND regen", () => {
    // Stalwart Defender class + UC Stalwart DR feat MUST NOT grant Inquisitor Stalwart
    const defender = {
      id: "act-sd",
      name: "Dwarf Defender",
      items: [
        { id: "c1", type: "class", name: "Stalwart Defender", system: { level: 5 } },
        { id: "f1", type: "feat", name: "Stalwart", system: { subType: "feat" } },
        { id: "f2", type: "feat", name: "Improved Stalwart", system: { subType: "feat" } },
        { id: "s1", type: "spell", name: "Evasion", system: {} },
      ],
      system: { attributes: { conditions: { helpless: true } } },
    };
    const defDefs = extractActorDefenses(defender);
    expect(defDefs.saveFeatures.stalwart).toBeUndefined();
    expect(defDefs.saveFeatures.evasion).toBeUndefined();
    expect(defDefs.saveFeatures.helpless).toBe(true);

    // Inquisitor Stalwart class feature DOES grant Stalwart
    const inquisitor = {
      id: "act-inq",
      name: "Imrijka",
      items: [{ id: "cf1", type: "feat", name: "Stalwart", system: { subType: "classFeat" } }],
      system: {},
    };
    expect(extractActorDefenses(inquisitor).saveFeatures.stalwart).toBe(true);

    // Barbarian native DR 2/— + Rule Element Increased DR (+1 add-explicit) stacks to 3!
    const barb = {
      id: "act-barb",
      name: "Amiri",
      system: { traits: { dr: [{ amount: 2, types: [] }] } },
      pf1eNext: {
        stage4: {
          derived: {
            defenses: {
              dr: [{ id: "inc-dr", value: 1, bypassLogic: "none", bypassTraits: [], stackExplicit: true, sourceLabel: "Increased DR" }],
              swarmSize: "tiny",
              regeneration: { amount: 5, suppressedBy: ["acid"] },
            },
          },
        },
      },
    };
    const barbDefs = extractActorDefenses(barb);
    expect(barbDefs.swarmSize).toBe("tiny");
    expect(barbDefs.regeneration?.amount).toBe(5);
    const barbHit = resolveDamage({ parts: [{ amount: 10, damageType: "slashing" }] }, { dr: barbDefs.dr });
    expect(barbHit.drApplied).toBe(3);
    expect(barbHit.finalHpDamage).toBe(7);

    // Conjunction regeneration "5 (bludgeoning and good)" requires BOTH bludgeoning AND good
    const conjRegen = extractActorDefenses({ system: { traits: { regen: "5 (bludgeoning and good)" } } }).regeneration!;
    expect(conjRegen.suppressedByGroups).toEqual([["bludgeoning", "good"]]);
    const bludOnly = resolveDamage({ parts: [{ amount: 10, damageType: "bludgeoning" }] }, { regeneration: conjRegen });
    expect(bludOnly.regenerationSuppressed).toBe(false);
    const bludAndGood = resolveDamage(
      { parts: [{ amount: 10, damageType: "bludgeoning" }], traits: ["good"] },
      { regeneration: conjRegen },
    );
    expect(bludAndGood.regenerationSuppressed).toBe(true);
  });
});

describe("Wave 3A — 4. damage-pipeline.ts Fixes (#18.8, #18.9, #18.16, #24.12)", () => {
  it("honors explicit multiplyOnCrit: true on energy parts while keeping omitted energy non-multiplied", () => {
    // Scorching Ray (energy with explicit multiplyOnCrit: true) crits ×2
    const scorchingRay = resolveDamagePipeline({
      instances: [{ label: "Scorching Ray", damageType: "fire", category: "energy", formula: "4d6", multiplyOnCrit: true }],
      isCritical: true,
      critMultiplier: 2,
      isSpell: true,
      rng: createSequenceRng([3, 3, 3, 3, 4, 4, 4, 4]),
    });
    expect(scorchingRay.finalHpDamage).toBe(28);

    // Flaming weapon rider (energy with omitted multiplyOnCrit) does NOT multiply on crit
    const flaming = resolveDamagePipeline({
      instances: [
        { label: "Longsword", damageType: "slashing", category: "weapon-base", formula: "1d8", flatBonus: 2 },
        { label: "Flaming", damageType: "fire", category: "energy", formula: "1d6" },
      ],
      isCritical: true,
      critMultiplier: 2,
      rng: createSequenceRng([5, 5, 4]),
    });
    expect(flaming.finalHpDamage).toBe(14 + 4);
  });

  it("fixes Clustered Shots Ghost Touch energy traits, per-hit Hardness, and healedAmount/healedUndead forwarding", () => {
    // Ghost Touch Flaming Bow via Clustered Shots vs Incorporeal: fire rider keeps ghostTouch -> 100% (6, not 3)!
    const ghostBow = resolveClusteredDamagePipeline({
      traits: ["ghostTouch"],
      enhancementBonus: 1,
      isWeaponAttack: true,
      targetDefense: { incorporeal: true },
      hits: [
        {
          instances: [
            { label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 10 },
            { label: "Flaming", damageType: "fire", category: "energy", fixedAmount: 6 },
          ],
        },
      ],
    });
    expect(ghostBow.finalHpDamage).toBe(16);

    // Clustered Shots vs Hardness 10: Hardness applies PER HIT (4×10), NEVER pooled (UC p. 91)
    const vsAnimatedObject = resolveClusteredDamagePipeline({
      isWeaponAttack: true,
      targetDefense: { hardness: 10 },
      hits: [
        { instances: [{ label: "Arrow 1", damageType: "piercing", category: "weapon-base", fixedAmount: 12 }] },
        { instances: [{ label: "Arrow 2", damageType: "piercing", category: "weapon-base", fixedAmount: 12 }] },
        { instances: [{ label: "Arrow 3", damageType: "piercing", category: "weapon-base", fixedAmount: 12 }] },
        { instances: [{ label: "Arrow 4", damageType: "piercing", category: "weapon-base", fixedAmount: 12 }] },
      ],
    });
    expect(vsAnimatedObject.finalHpDamage).toBe(8);
    expect(vsAnimatedObject.defenseAudit.hardnessApplied).toBe(40);

    // Clustered Shots arrow with piercing + fire vs Hardness 10 applies Hardness ONCE per arrow (not twice!)
    const flamingVsHardness = resolveClusteredDamagePipeline({
      isWeaponAttack: true,
      targetDefense: { hardness: 10 },
      hits: [
        {
          instances: [
            { label: "Arrow 1", damageType: "piercing", category: "weapon-base", fixedAmount: 8 },
            { label: "Flaming", damageType: "fire", category: "energy", fixedAmount: 6 },
          ],
        },
      ],
    });
    expect(flamingVsHardness.finalHpDamage).toBe(4);
    expect(flamingVsHardness.defenseAudit.hardnessApplied).toBe(10);

    // Clustered negative energy forwards healedAmount and healedUndead
    const clusteredUndead = resolveClusteredDamagePipeline({
      targetDefense: { isUndead: true },
      isSpell: true,
      hits: [
        { instances: [{ label: "Bolt 1", damageType: "negative", category: "energy", fixedAmount: 7 }] },
        { instances: [{ label: "Bolt 2", damageType: "negative", category: "energy", fixedAmount: 5 }] },
      ],
    });
    expect(clusteredUndead.finalHpDamage).toBe(0);
    expect(clusteredUndead.resolution.healedAmount).toBe(12);
    expect(clusteredUndead.resolution.healedUndead).toBe(true);
  });

  it("applies CRB p. 179 min-1 nonlethal clamping after combining damageModifiers, carries secondaryDamageTypes, uses extraCritTimes, and logs suppressed precision modifiers", () => {
    // 1d4 rolling 1, Str -2 (= -1), +2 Inspire Courage -> combined = 1 LETHAL (not 1 + 2 = 3!)
    const lowStrWithInspire = resolveDamagePipeline({
      instances: [{ label: "Dagger", damageType: "piercing", category: "weapon-base", formula: "1d4", flatBonus: -2 }],
      damageModifiers: [{ target: "damage", bonusType: "competence", value: 2, sourceTag: "inspire", sourceLabel: "Inspire Courage" }],
      rng: createSequenceRng([1]),
    });
    expect(lowStrWithInspire.finalHpDamage).toBe(1);
    expect(lowStrWithInspire.nonlethalDamage).toBe(0);

    // 1d4 rolling 1, Str -2, no bonus -> 1 NONLETHAL (CRB p. 179)
    const lowStrMinOne = resolveDamagePipeline({
      instances: [{ label: "Dagger", damageType: "piercing", category: "weapon-base", formula: "1d4", flatBonus: -2 }],
      rng: createSequenceRng([1]),
    });
    expect(lowStrMinOne.finalHpDamage).toBe(1);
    expect(lowStrMinOne.nonlethalDamage).toBe(1);

    // Morningstar (piercing + bludgeoning) carries secondaryDamageTypes onto Power Attack -> full damage vs Tiny Swarm!
    const morningstarVsSwarm = resolveDamagePipeline({
      instances: [
        { label: "Morningstar", damageType: "piercing", secondaryDamageTypes: ["bludgeoning"], category: "weapon-base", fixedAmount: 8 },
      ],
      damageModifiers: [{ target: "damage", bonusType: "untyped", value: 6, sourceTag: "pa", sourceLabel: "Power Attack" }],
      isWeaponAttack: true,
      targetDefense: { swarmSize: "tiny" },
    });
    expect(morningstarVsSwarm.finalHpDamage).toBe(14);

    // crit-burst uses floored extraCritTimes (2.5 -> floor(2.5)=2 -> 1 repeat, not 2!)
    const burst = resolveDamagePipeline({
      instances: [
        { label: "Sword", damageType: "slashing", category: "weapon-base", fixedAmount: 10 },
        { label: "Flaming Burst", damageType: "fire", category: "crit-burst", fixedAmount: 5 },
      ],
      isCritical: true,
      critMultiplier: 2.5,
    });
    const burstLine = burst.auditLines.find((l) => l.category === "crit-burst");
    expect(burstLine?.rawAmount).toBe(5);

    // Suppressed flat precision damageModifiers emit an audit line with suppression note
    const suppressedPrecMod = resolveDamagePipeline({
      instances: [{ label: "Rapier", damageType: "piercing", category: "weapon-base", fixedAmount: 8 }],
      damageModifiers: [{ target: "damage", bonusType: "untyped", value: 5, sourceTag: "precise-strike", sourceLabel: "Precise Strike", isPrecision: true }],
      suppressPrecision: true,
      precisionSuppressionReason: "concealment blocks precision",
    });
    expect(suppressedPrecMod.finalHpDamage).toBe(8);
    expect(suppressedPrecMod.auditLines.some((l) => l.isPrecision && l.adjustments.includes("concealment blocks precision"))).toBe(true);
  });
});

describe("Wave 3A — 5. hp-adjustment.ts & apply-damage.mjs Fixes (#18.11, #18.13, #18.15, #18.16)", () => {
  it("forwards full defenses & undead healing, nonlethal vulnerability text, Temp HP stacking & threshold, and fixes Healed +0 HP card", () => {
    // Undead negative energy healing in hp-adjustment
    const skeleton: HpAdjustmentActorSnapshot = {
      name: "Skeleton",
      hpCurrent: 10,
      hpMax: 25,
      hpTemp: 0,
      hpNonlethal: 0,
      defenses: { isUndead: true, creatureTypes: ["undead"] },
    };
    const negRes = previewTrackedHpAdjustment(skeleton, {
      mode: "damage",
      amount: 12,
      damageType: "negative",
      resolveDefenses: true,
      isSpell: true,
    });
    expect(negRes.healedAmount).toBe(12);
    expect(negRes.healedUndead).toBe(true);
    expect(negRes.after.hp).toBe(22);

    // Nonlethal mode emits vulnerability amplification text
    const frostGiant: HpAdjustmentActorSnapshot = {
      name: "Frost Giant",
      hpCurrent: 100,
      hpMax: 100,
      hpTemp: 0,
      hpNonlethal: 0,
      defenses: { energyVulnerability: ["fire"] },
    };
    const nlVuln = previewTrackedHpAdjustment(frostGiant, {
      mode: "nonlethal",
      amount: 10,
      damageType: "fire",
      resolveDefenses: true,
    });
    expect(nlVuln.effectiveAmount).toBe(15);
    expect(nlVuln.defenseSummary).toContain("Vulnerability amplified");

    // Temp HP: same-source replace (False Life + False Life) vs different-source stack (Aid + False Life)
    const caster: HpAdjustmentActorSnapshot = {
      name: "Wizard",
      hpCurrent: 30,
      hpMax: 30,
      hpTemp: 10,
      tempHpSources: { "spell:false-life": 10 },
      hpNonlethal: 0,
    };
    const sameSourceLower = previewTrackedHpAdjustment(caster, {
      mode: "temp-hp",
      amount: 8,
      sourceTag: "spell:false-life",
    });
    expect(sameSourceLower.after.temp).toBe(10);
    expect(sameSourceLower.tempHpReplaced).toBe(false);

    const sameSourceHigher = previewTrackedHpAdjustment(caster, {
      mode: "temp-hp",
      amount: 14,
      sourceTag: "spell:false-life",
    });
    expect(sameSourceHigher.after.temp).toBe(14);

    const distinctSource = previewTrackedHpAdjustment(caster, {
      mode: "temp-hp",
      amount: 8,
      sourceTag: "spell:aid",
    });
    expect(distinctSource.after.temp).toBe(18);

    // Temp HP included in nonlethal threshold check (10 HP + 15 Temp HP vs 12 nonlethal -> NOT unconscious!)
    const bufferedPc: HpAdjustmentActorSnapshot = {
      name: "Paladin",
      hpCurrent: 10,
      hpMax: 20,
      hpTemp: 15,
      hpNonlethal: 0,
    };
    const nlWithTemp = previewTrackedHpAdjustment(bufferedPc, { mode: "nonlethal", amount: 12 });
    expect(nlWithTemp.nonlethalTransition.conditionToApply).toBeNull();

    // Dual-healing nonlethal at full lethal HP must NOT print "Healed +0 HP"
    const bruisedPc: HpAdjustmentActorSnapshot = {
      name: "Monk",
      hpCurrent: 30,
      hpMax: 30,
      hpTemp: 0,
      hpNonlethal: 12,
      dualHeal: true,
    };
    const nlHeal = previewTrackedHpAdjustment(bruisedPc, { mode: "heal", amount: 8, dualHeal: true });
    const card = formatTrackedHpAuditCard(bruisedPc, nlHeal);
    expect(card.summaryLine).not.toContain("Healed +0 HP");
    expect(card.summaryLine).toContain("Healed 8 nonlethal damage");
  });

  it("fixes ApplyDamage addonMaterial lookup, epic/alignment natural DR bypass, manual overrides, and legacy AND DR + untyped Hardness", async () => {
    const restore = installFoundryModuleShims();
    try {
      // @ts-expect-error -- Foundry .mjs module without .d.ts declarations
      const { ApplyDamage } = await import("../../module/applications/apply-damage.mjs");

      const materialMap = new Map<string, { id: string; treatedAs?: string }>([
        ["steel", { id: "steel" }],
        ["alchemicalSilver", { id: "alchemicalSilver" }],
      ]);
      (globalThis as Record<string, unknown>).pf1 = {
        config: { enhancementMaterialPenetration: {}, damageResistances: { good: "Good", evil: "Evil", lawful: "Lawful", chaotic: "Chaotic" } },
        utils: {
          deepClone: <T>(x: T): T => JSON.parse(JSON.stringify(x)),
          internal: { callOldHook: () => {} },
        },
        registry: {
          materials: { get: (id: string) => materialMap.get(id) },
          damageTypes: {
            get: (id: string) => ({
              id,
              isPhysical: id === "slashing" || id === "piercing" || id === "bludgeoning",
              isEnergy: id === "fire" || id === "cold",
            }),
          },
        },
      };

      // 1. addonMaterial uses addonId (Silversheen / alchemicalSilver) + epic natural DR + alignment subtype bypass
      const evalShim: Record<string, unknown> = {
        constructor: { ADAMANTINE_ID: "adamantine", ADAMANTINE_THRESHOLD: 20 },
        materials: new Set<string>(),
        damageOptions: {},
        isMagic: false,
        adamantine: false,
        options: {
          action: {
            enhancementBonus: 0,
            normalMaterial: "steel",
            addonMaterial: ["alchemicalSilver"],
            item: { type: "attack", subType: "natural" },
            actor: {
              getDefenses: () => ({ dr: [{ types: [{ id: "magic" }, { id: "epic" }] }] }),
              system: { traits: { creatureSubtypes: new Set(["evil", "lawful"]) } },
            },
          },
        },
      };
      ApplyDamage.prototype._evaluateAttack.call(evalShim);
      expect(evalShim.isMagic).toBe(true);
      const mats = evalShim.materials as Set<string>;
      expect(mats.has("alchemicalSilver")).toBe(true);
      expect(mats.has("epic")).toBe(true);
      expect(mats.has("evil")).toBe(true);
      expect(mats.has("lawful")).toBe(true);

      // 2. Legacy fallback honors DR AND conjunction AND applies Hardness to untyped damage
      const legacyShim: Record<string, unknown> = {
        constructor: { ADAMANTINE_ID: "adamantine", ADAMANTINE_THRESHOLD: 20 },
        isMagic: false,
        adamantine: false,
        materials: new Set(["alchemicalSilver"]),
        value: 20,
        bonus: 0,
        bonusType: "untyped",
        reduction: 0,
        isHealing: false,
        damageOptions: {},
        instances: [{ value: 20, types: ["untyped"] }],
        targets: new Map(),
      };
      // Silver alone must NOT bypass DR/good and silver (operator: false => AND)
      const isReduced = ApplyDamage.prototype._isReducedBy.call(
        legacyShim,
        {},
        { isPhysical: true, isEnergy: false, typeIds: new Set(["piercing"]) },
        { hasGeneric: false, custom: false, operator: false, typeIds: new Set(["good", "alchemicalSilver"]) },
        true,
      );
      expect(isReduced).toBe(true);

      // Untyped damage reduced by Hardness 8 in legacy fallback
      const legacyTarget: Record<string, unknown> = {
        uuid: "Actor.legacy-wall",
        actor: { name: "Wall" }, // no resolveDamageDefenses -> legacy fallback
        ratio: 1,
        dr: [],
        er: [],
        di: [],
        dv: [],
        hardness: { active: true, available: true, effective: 8, value: 8 },
        reduction: { manual: 0, total: 0 },
        amplification: { total: 0 },
      };
      (legacyShim.targets as Map<string, Record<string, unknown>>).set("Actor.legacy-wall", legacyTarget);
      legacyShim.fullImmunities = new Set();
      legacyShim.conditionalImmunities = new Set();
      legacyShim._processVulnerabilities = ApplyDamage.prototype._processVulnerabilities.bind(legacyShim);
      legacyShim._processImmunities = ApplyDamage.prototype._processImmunities.bind(legacyShim);
      legacyShim._processReductions = ApplyDamage.prototype._processReductions.bind(legacyShim);
      legacyShim._applyReduction = ApplyDamage.prototype._applyReduction.bind(legacyShim);
      ApplyDamage.prototype._refreshTarget.call(legacyShim, "Actor.legacy-wall");
      expect(legacyTarget.total).toBe(12); // 20 untyped - 8 hardness = 12

      // 3. Canonical preview honors manual dialog overrides (disabling DR via checkbox) & forwards isAreaEffect
      const canonicalShim: Record<string, unknown> = {
        constructor: { ADAMANTINE_ID: "adamantine", ADAMANTINE_THRESHOLD: 20 },
        isMagic: false,
        adamantine: false,
        materials: new Set<string>(),
        value: 20,
        bonus: 0,
        bonusType: "fire",
        reduction: 0,
        isHealing: false,
        damageOptions: { isAreaEffect: true },
        extraOptions: {},
        instances: [{ value: 20, types: ["fire"] }],
        targets: new Map(),
      };
      let capturedOpts: Record<string, unknown> | null = null;
      const swarmActor = {
        name: "Spider Swarm",
        system: { traits: { creatureSubtypes: ["swarm"], size: "dim", dr: [{ amount: 5, types: [] }] } },
        resolveDamageDefenses: (_insts: unknown, opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return { totalDamage: 30, instances: [] };
        },
      };
      const canonicalTarget: Record<string, unknown> = {
        uuid: "Actor.swarm",
        actor: swarmActor,
        ratio: 1,
        dr: [{ active: false, value: 5, typeIds: new Set() }],
        er: [],
        di: [],
        dv: [],
        hardness: { active: false, available: false, value: 0 },
        reduction: { manual: 0, total: 0 },
        amplification: { total: 0 },
      };
      (canonicalShim.targets as Map<string, Record<string, unknown>>).set("Actor.swarm", canonicalTarget);
      ApplyDamage.prototype._refreshTarget.call(canonicalShim, "Actor.swarm");
      expect(capturedOpts).toMatchObject({ isAreaEffect: true });
      expect(canonicalTarget.total).toBe(30);

      // Manual dialog override disables DR toggle -> bypasses DR 5 in canonical preview!
      canonicalTarget._hasManualDefenseOverrides = true;
      canonicalShim.instances = [{ value: 20, types: ["slashing"] }];
      canonicalShim.damageOptions = { isWeaponAttack: false };
      ApplyDamage.prototype._refreshTarget.call(canonicalShim, "Actor.swarm");
      expect(canonicalTarget.total).toBe(20);
      const overrideOpts = ApplyDamage.prototype._getTargetDamageOptions.call(canonicalShim, canonicalTarget);
      expect(overrideOpts.resolveDefenses).toBe(false);
    } finally {
      restore();
    }
  });
});
