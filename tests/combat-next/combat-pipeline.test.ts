import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  ActionResolver,
  buildAttackChatCardContext,
  createSequenceRng,
  resolveAction,
  resolveSingleAttack,
  toActionResolutionOutcomes,
  type TargetCombatProfile,
} from "../../module/combat-next/action-resolver";
import {
  DamagePipeline,
  resolveClusteredDamagePipeline,
  resolveDamagePipeline,
} from "../../module/combat-next/damage-pipeline";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

describe("PF1e-Next Phase 1-3 Combat Pipeline (ActionResolver + DamagePipeline)", () => {
  it("resolves a 3-iterative melee full attack with Power Attack + Flanking + Haste via BonusLedger", () => {
    const target: TargetCombatProfile = {
      tokenId: "tok-ogre-chief",
      name: "Ogre Warlord",
      ac: 26,
      touchAc: 11,
      flatFootedAc: 25,
      cmd: 30,
    };

    // Level 11 Fighter (BAB +11):
    // - Base iteratives: +11 / +6 / +1 (3 iteratives) + Haste bonus attack (+11) = 4 attacks.
    // - Base attack bonus passed: 19 (BAB 11 + Str 6 + Weapon +2).
    // - Tactical toggles: Power Attack (-3 atk, +9 dmg 2H), Flanking (+2 atk), Haste (+1 atk).
    // - Morale stack test: Heroism (+2 morale) shadows Bless (+1 morale) via BonusLedger.
    // Net modifier from ledger: -3 + 2 + 1 + 2 = +2 -> attacks at +21 / +21 (Haste) / +16 / +11!
    //
    // Deterministic RNG trace:
    // Atk 1 (Iterative 1, +21): d20=10 -> 31 vs AC 26 (Hit) -> 2d6=[4, 5] + 11 base + 9 PA = 29
    // Atk 2 (Haste,       +21): d20=1  -> 22 (Nat 1 Auto-Miss!)
    // Atk 3 (Iterative 2, +16): d20=10 -> 26 vs AC 26 (Hit) -> 2d6=[6, 3] + 11 base + 9 PA = 29
    // Atk 4 (Iterative 3, +11): d20=20 -> 31 (Nat 20 Auto-Hit & Threat!), Confirm d20=12 -> 23 < 26 (Fail confirm)
    //                           -> Normal damage 2d6=[5, 6] + 11 base + 9 PA = 31
    const rng = createSequenceRng([
      10, 4, 5,
      1,
      10, 6, 3,
      20, 12, 5, 6,
    ]);

    const result = resolveAction({
      actionName: "+2 Greatsword",
      attackerName: "Valeros",
      attackKind: "melee",
      weaponGrip: "2h",
      bab: 11,
      baseAttackBonus: 19,
      fullAttack: true,
      critThreatMin: 19,
      critMultiplier: 2,
      enhancementBonus: 2,
      toggles: {
        powerAttack: true,
        flanking: true,
        haste: true,
      },
      attackModifiers: [
        { target: "attack", bonusType: "morale", value: 2, sourceTag: "spell:heroism", sourceLabel: "Heroism" },
        { target: "attack", bonusType: "morale", value: 1, sourceTag: "spell:bless", sourceLabel: "Bless" },
      ],
      damageInstances: [
        { label: "Greatsword", formula: "2d6", flatBonus: 11, damageType: "slashing", category: "weapon-base" },
      ],
      target,
      rng,
    });

    expect(result.attacks).toHaveLength(4);
    expect(result.attacks.map((a) => a.label)).toEqual([
      "Iterative 1",
      "Haste",
      "Iterative 2",
      "Iterative 3",
    ]);
    expect(result.attacks.map((a) => a.attackBonus)).toEqual([21, 21, 16, 11]);
    expect(result.attacks.map((a) => a.hitStatus)).toEqual(["hit", "miss", "hit", "hit"]);

    // Verify Natural 1 auto-miss and Natural 20 auto-hit with failed confirm
    expect(result.attacks[1]?.isNaturalOne).toBe(true);
    expect(result.attacks[1]?.finalHpDamage).toBe(0);
    expect(result.attacks[3]?.isNaturalTwenty).toBe(true);
    expect(result.attacks[3]?.critConfirm?.threatened).toBe(true);
    expect(result.attacks[3]?.critConfirm?.confirmed).toBe(false);

    // Verify exact damage totals (29 + 0 + 29 + 31 = 89)
    expect(result.attacks[0]?.finalHpDamage).toBe(29);
    expect(result.attacks[2]?.finalHpDamage).toBe(29);
    expect(result.attacks[3]?.finalHpDamage).toBe(31);
    expect(result.totalFinalHpDamage).toBe(89);
    expect(result.hitCount).toBe(3);
    expect(result.missCount).toBe(1);

    // Verify BonusLedger shadowed Bless (+1 morale) under Heroism (+2 morale)
    expect(result.shadowedModifiers.some((s) => s.sourceTag === "spell:bless")).toBe(true);

    // Verify phase-1 index compatibility helper
    const outcomes = toActionResolutionOutcomes(result);
    expect(outcomes).toHaveLength(4);
    expect(outcomes[0]).toMatchObject({
      targetTokenId: "tok-ogre-chief",
      hitStatus: "hit",
      damage: { rawTotal: 29, finalTotal: 29, drBlocked: 0 },
    });
  });

  it("resolves Manyshot + Rapid Shot + Clustered Shots applying DR strictly ONCE across all hitting arrows", () => {
    const demonTarget: TargetCombatProfile = {
      tokenId: "tok-vrock",
      name: "Vrock Demon",
      ac: 22,
      touchAc: 12,
      flatFootedAc: 20,
      defense: {
        dr: [
          {
            id: "vrock-dr",
            value: 10,
            bypassLogic: "or",
            bypassTraits: ["good"],
            sourceLabel: "DR 10/good",
          },
        ],
        energyResistance: [
          {
            id: "vrock-fire-resist",
            energyType: "fire",
            value: 5,
            sourceLabel: "Resist Fire 5",
          },
        ],
      },
    };

    // Level 11 Archer (BAB +11):
    // Slots: Manyshot (+0, 2 arrows), Rapid Shot (+0), Iterative 2 (-5), Iterative 3 (-10)
    // Rapid Shot applies -2 to all 4 rolls: base 18 - 2 = +16 / +16 / +11 / +6.
    // Hit rolls:
    //   Atk 1 (Manyshot, +16): d20=10 -> 26 >= 22 (Hit: 2 arrows!)
    //   Atk 2 (Rapid,    +16): d20=8  -> 24 >= 22 (Hit: 1 arrow)
    //   Atk 3 (Iter 2,   +11): d20=12 -> 23 >= 22 (Hit: 1 arrow)
    //   Atk 4 (Iter 3,   +6):  d20=9  -> 15 < 22  (Miss!)
    // Clustered Shots rolls damage after hit checks (4 hitting arrows total):
    //   Arrow 1 (Manyshot #1): 1d8=[6]+8=14 piercing, 1d6=[4] fire
    //   Arrow 2 (Manyshot #2): 1d8=[5]+8=13 piercing, 1d6=[6] fire
    //   Arrow 3 (Rapid Shot):  1d8=[4]+8=12 piercing, 1d6=[3] fire
    //   Arrow 4 (Iterative 2): 1d8=[7]+8=15 piercing, 1d6=[5] fire
    // Physical pooled: 14 + 13 + 12 + 15 = 54 piercing -> DR 10 applied ONCE -> 44 piercing!
    // Fire resolved per arrow against Resist Fire 5:
    //   max(0, 4-5) + max(0, 6-5) + max(0, 3-5) + max(0, 5-5) = 0 + 1 + 0 + 0 = 1 fire!
    // Total final HP damage = 45 (vs 15 without Clustered Shots!).
    const rngClustered = createSequenceRng([
      10, 8, 12, 9,
      6, 4,
      5, 6,
      4, 3,
      7, 5,
    ]);

    const clustered = resolveAction({
      actionName: "+2 Flaming Composite Longbow",
      attackerName: "Harsk",
      attackKind: "ranged",
      weaponGrip: "ranged",
      bab: 11,
      baseAttackBonus: 18,
      fullAttack: true,
      enhancementBonus: 2,
      toggles: {
        manyshot: true,
        rapidShot: true,
        clusteredShots: true,
      },
      damageInstances: [
        { label: "Longbow", formula: "1d8", flatBonus: 8, damageType: "piercing", category: "weapon-base" },
        { label: "Flaming", formula: "1d6", damageType: "fire", category: "elemental" },
      ],
      target: demonTarget,
      rng: rngClustered,
    });

    expect(clustered.clusteredShotsApplied).toBe(true);
    expect(clustered.attacks).toHaveLength(4);
    expect(clustered.attacks[0]?.isManyshot).toBe(true);
    expect(clustered.attacks[0]?.arrowCount).toBe(2);
    expect(clustered.hitCount).toBe(3);
    expect(clustered.missCount).toBe(1);
    expect(clustered.clusteredDamage).not.toBeNull();
    expect(clustered.clusteredDamage?.defenseAudit.drApplied).toBe(10);
    expect(clustered.clusteredDamage?.defenseAudit.energyResistedTotal).toBe(17);
    expect(clustered.totalRawDamage).toBe(72); // 54 piercing + 18 fire
    expect(clustered.totalFinalHpDamage).toBe(45); // (54 - 10) + 1 fire

    // Contrast: WITHOUT Clustered Shots, DR 10 applies to EVERY arrow (4 × 10 = 40 blocked -> 15 final!)
    const rngUnclustered = createSequenceRng([
      10, 6, 4, 5, 6, // Manyshot: Atk 10, Arrow 1 (6,4), Arrow 2 (5,6)
      8, 4, 3,        // Rapid Shot: Atk 8, Arrow (4,3)
      12, 7, 5,       // Iterative 2: Atk 12, Arrow (7,5)
      9,              // Iterative 3: Atk 9 (Miss)
    ]);

    const unclustered = resolveAction({
      actionName: "+2 Flaming Composite Longbow",
      attackerName: "Harsk",
      attackKind: "ranged",
      weaponGrip: "ranged",
      bab: 11,
      baseAttackBonus: 18,
      fullAttack: true,
      enhancementBonus: 2,
      toggles: {
        manyshot: true,
        rapidShot: true,
        clusteredShots: false,
      },
      damageInstances: [
        { label: "Longbow", formula: "1d8", flatBonus: 8, damageType: "piercing", category: "weapon-base" },
        { label: "Flaming", formula: "1d6", damageType: "fire", category: "elemental" },
      ],
      target: demonTarget,
      rng: rngUnclustered,
    });

    expect(unclustered.clusteredShotsApplied).toBe(false);
    // Arrow 1: (14-10)+0=4, Arrow 2: (13-10)+1=4, Arrow 3: (12-10)+0=2, Arrow 4: (15-10)+0=5 => 15!
    expect(unclustered.totalFinalHpDamage).toBe(15);
  });

  it("enforces exact PF1e Mirror Image hit pop AND miss-by-4 pop while tracking remaining figments", () => {
    const wizardTarget: TargetCombatProfile = {
      tokenId: "tok-wizard",
      name: "Illusionist",
      ac: 24,
      touchAc: 14,
      flatFootedAc: 20,
      mirrorImages: 3,
    };

    // 5 explicit attacks at +10 against AC 24 with 3 initial Mirror Images:
    // 1. d20=16 -> 26 >= 24 (Hit) -> Mirror Image d4=3 (>1) -> POP figment (3 -> 2), 0 dmg!
    // 2. d20=10 -> 20 vs 24 (Missed by 4 <= 5!) -> Near-miss POP figment (2 -> 1), 0 dmg!
    // 3. d20=8  -> 18 vs 24 (Missed by 6 > 5)   -> Plain miss, figments stay 1!
    // 4. d20=1  -> 11 (Nat 1 Auto-Miss)         -> Plain miss (does not pop), figments stay 1!
    // 5. d20=15 -> 25 >= 24 (Hit) -> Mirror Image d2=1 (real target!) -> Hits for 1d8(6)+5 = 11!
    const rng = createSequenceRng([
      16, 3,
      10,
      8,
      1,
      15, 1, 6,
    ]);

    const result = resolveAction({
      actionName: "Longsword",
      attackKind: "melee",
      baseAttackBonus: 10,
      attacks: [
        { label: "Swing 1" },
        { label: "Swing 2" },
        { label: "Swing 3" },
        { label: "Swing 4" },
        { label: "Swing 5" },
      ],
      damageInstances: [
        { label: "Longsword", formula: "1d8", flatBonus: 5, damageType: "slashing", category: "weapon-base" },
      ],
      target: wizardTarget,
      rng,
    });

    expect(result.attacks[0]?.hitStatus).toBe("mirror-image-popped");
    expect(result.attacks[0]?.mirrorImage).toEqual({
      imagesBefore: 3,
      imagesAfter: 2,
      roll: 3,
      dieSides: 4,
      popped: true,
      popReason: "hit-figment",
    });
    expect(result.attacks[0]?.finalHpDamage).toBe(0);

    expect(result.attacks[1]?.hitStatus).toBe("mirror-image-popped");
    expect(result.attacks[1]?.margin).toBe(-4);
    expect(result.attacks[1]?.mirrorImage).toEqual({
      imagesBefore: 2,
      imagesAfter: 1,
      roll: null,
      dieSides: null,
      popped: true,
      popReason: "near-miss",
    });

    expect(result.attacks[2]?.hitStatus).toBe("miss");
    expect(result.attacks[3]?.hitStatus).toBe("miss");
    expect(result.attacks[4]?.hitStatus).toBe("hit");
    expect(result.attacks[4]?.mirrorImage?.popped).toBe(false);
    expect(result.attacks[4]?.finalHpDamage).toBe(11);

    expect(result.mirrorImagesPopped).toBe(2);
    expect(result.finalMirrorImagesRemaining).toBe(1);
    expect(result.totalFinalHpDamage).toBe(11);
  });

  it("handles Critical Confirm, non-multiplied Sneak Attack & Flaming dice, and Fortification negation", () => {
    const armoredTarget: TargetCombatProfile = {
      tokenId: "tok-knight",
      name: "Fortified Knight",
      ac: 22,
      touchAc: 12,
      flatFootedAc: 20,
      fortificationPercent: 50,
    };

    const damageInstances = [
      { label: "Scythe", formula: "2d4", flatBonus: 8, damageType: "slashing", category: "weapon-base" as const },
      { label: "Sneak Attack", formula: "3d6", damageType: "slashing", category: "precision" as const },
      { label: "Flaming", formula: "1d6", damageType: "fire", category: "elemental" as const },
    ];

    // Case A: Confirmed ×3 crit where Fortification 50% FAILS to block (fortRoll = 72 > 50).
    // Threat d20=20 (nat 20), Confirm d20=14 (+12 = 26 >= 22), Fortification d100=72 (>50, bypassed).
    // Weapon base: 2d4=[3,4]+8 = 15.
    // Weapon crit (×3 -> 2 extra rolls): (2d4=[2,3]+8=13) + (2d4=[4,4]+8=16) = 29.
    // Sneak Attack (NOT multiplied!): 3d6=[5,4,6] = 15.
    // Flaming (NOT multiplied!): 1d6=[5] = 5.
    // Total = 15 + 29 + 15 + 5 = 64!
    const confirmedCrit = resolveSingleAttack({
      actionName: "+1 Flaming Scythe",
      attackKind: "melee",
      baseAttackBonus: 12,
      critThreatMin: 20,
      critMultiplier: 3,
      enhancementBonus: 1,
      damageInstances,
      target: armoredTarget,
      rng: createSequenceRng([20, 14, 72, 3, 4, 2, 3, 4, 4, 5, 4, 6, 5]),
    });

    const stepA = confirmedCrit.attacks[0]!;
    expect(stepA.hitStatus).toBe("critical-hit");
    expect(stepA.critConfirm?.confirmed).toBe(true);
    expect(stepA.fortification).toEqual({ fortificationPercent: 50, roll: 72, negated: false });
    expect(stepA.finalHpDamage).toBe(64);

    // Verify Sneak Attack & Flaming were rolled strictly once (3 dice & 1 die, NOT multiplied ×3)
    const sneakLine = stepA.damage?.auditLines.find((l) => l.label === "Sneak Attack");
    const flamingLine = stepA.damage?.auditLines.find((l) => l.label === "Flaming");
    expect(sneakLine?.rolls).toEqual([5, 4, 6]);
    expect(sneakLine?.rawAmount).toBe(15);
    expect(flamingLine?.rolls).toEqual([5]);
    expect(flamingLine?.rawAmount).toBe(5);

    // Case B: Confirmed threat NEGATED by Moderate Fortification 50% (fortRoll = 33 <= 50)!
    // Downgrades to normal "hit", weapon base is NOT multiplied, Sneak Attack is negated (0),
    // while Flaming fire STILL applies normally!
    // Base 2d4=[3,4]+8 = 15 slashing; Sneak Attack suppressed (0); Flaming 1d6=[6] = 6 fire -> 21 total!
    const blockedByFort = resolveSingleAttack({
      actionName: "+1 Flaming Scythe",
      attackKind: "melee",
      baseAttackBonus: 12,
      critThreatMin: 20,
      critMultiplier: 3,
      enhancementBonus: 1,
      damageInstances,
      target: armoredTarget,
      rng: createSequenceRng([20, 14, 33, 3, 4, 6]),
    });

    const stepB = blockedByFort.attacks[0]!;
    expect(stepB.hitStatus).toBe("hit");
    expect(stepB.critConfirm?.confirmed).toBe(false);
    expect(stepB.critConfirm?.blockedReason).toBe("fortification");
    expect(stepB.fortification).toEqual({ fortificationPercent: 50, roll: 33, negated: true });
    expect(stepB.finalHpDamage).toBe(21);
  });

  it("enforces RE-008 DR 15/good and silver conjunction: rejects plain silver, bypassed by +5 or holy silver", () => {
    const pitFiendDefense = {
      dr: [
        {
          id: "pit-fiend-dr",
          value: 15,
          bypassLogic: "and" as const,
          bypassTraits: ["good", "alchemicalSilver"],
          sourceLabel: "DR 15/good and silver",
        },
      ],
    };

    const instances = [
      { label: "Longsword", fixedAmount: 24, damageType: "slashing", category: "weapon-base" as const },
    ];

    // 1. Plain alchemical silver weapon -> lacks "good" -> DR 15 applies! (24 - 15 = 9)
    const plainSilver = resolveDamagePipeline({
      instances,
      traits: ["alchemicalSilver"],
      enhancementBonus: 0,
      targetDefense: pitFiendDefense,
    });
    expect(plainSilver.defenseAudit.drBypassed).toBe(false);
    expect(plainSilver.defenseAudit.drApplied).toBe(15);
    expect(plainSilver.finalHpDamage).toBe(9);

    // 2. +3 weapon (bypasses silver & cold iron, STILL lacks "good") -> DR 15 applies!
    const plusThree = resolveDamagePipeline({
      instances,
      enhancementBonus: 3,
      targetDefense: pitFiendDefense,
    });
    expect(plusThree.defenseAudit.drBypassed).toBe(false);
    expect(plusThree.defenseAudit.drApplied).toBe(15);
    expect(plusThree.finalHpDamage).toBe(9);

    // 3. +5 weapon -> penetrates magic, coldIron, silver, adamantine, AND alignment -> bypassed!
    const plusFive = resolveDamagePipeline({
      instances,
      enhancementBonus: 5,
      targetDefense: pitFiendDefense,
    });
    expect(plusFive.defenseAudit.drBypassed).toBe(true);
    expect(plusFive.defenseAudit.drApplied).toBe(0);
    expect(plusFive.finalHpDamage).toBe(24);

    // 4. +1 Holy Silver weapon (`good` + `alchemicalSilver`) -> bypassed!
    const holySilver = resolveDamagePipeline({
      instances,
      enhancementBonus: 1,
      traits: ["good", "alchemicalSilver"],
      targetDefense: pitFiendDefense,
    });
    expect(holySilver.defenseAudit.drBypassed).toBe(true);
    expect(holySilver.defenseAudit.drApplied).toBe(0);
    expect(holySilver.finalHpDamage).toBe(24);
  });

  it("fixes RE-001 & RE-002: applies +50% Fire Vulnerability directly to final HP damage", () => {
    const frostGiant: TargetCombatProfile = {
      tokenId: "tok-frost-giant",
      name: "Frost Giant",
      ac: 21,
      touchAc: 9,
      flatFootedAc: 21,
      defense: {
        energyVulnerability: ["fire"],
        energyImmunity: ["cold"],
      },
    };

    // Hit with 16 slashing + 10 fire (vulnerable -> +50% = 15) + 8 cold (immune -> 0) => 31 HP damage!
    const result = resolveSingleAttack({
      actionName: "Elemental Blade",
      attackKind: "melee",
      baseAttackBonus: 14,
      damageInstances: [
        { label: "Blade", fixedAmount: 16, damageType: "slashing", category: "weapon-base" },
        { label: "Flaming", fixedAmount: 10, damageType: "fire", category: "elemental" },
        { label: "Frost", fixedAmount: 8, damageType: "cold", category: "elemental" },
      ],
      target: frostGiant,
      rng: createSequenceRng([12]),
    });

    const dmg = result.attacks[0]?.damage;
    expect(dmg).not.toBeNull();
    expect(dmg?.defenseAudit.vulnerabilityBonusTotal).toBe(5);
    expect(dmg?.breakdown.vulnerabilityMultiplier).toBe(1.5);
    expect(dmg?.finalHpDamage).toBe(31);
    expect(result.totalFinalHpDamage).toBe(31);
  });

  it("depletes finite Stoneskin DR pool across hits until exhaustion without mutating input defense", () => {
    const stoneskinDefense = {
      dr: [
        {
          id: "stoneskin",
          value: 10,
          bypassLogic: "or" as const,
          bypassTraits: ["adamantine"],
          poolRemaining: 25,
          sourceLabel: "Stoneskin (DR 10/adamantine)",
        },
      ],
    };

    const casterTarget: TargetCombatProfile = {
      tokenId: "tok-mage",
      name: "Abjurer",
      ac: 18,
      touchAc: 12,
      flatFootedAc: 16,
      defense: stoneskinDefense,
    };

    // 4 guaranteed hits dealing 18 slashing damage each against Stoneskin (DR 10, 25 HP pool):
    // Hit 1: absorbs 10 -> 8 dmg (pool 25 -> 15)
    // Hit 2: absorbs 10 -> 8 dmg (pool 15 -> 5)
    // Hit 3: absorbs  5 -> 13 dmg (pool 5 -> 0, EXHAUSTED!)
    // Hit 4: absorbs  0 -> 18 dmg (pool stays 0)
    const result = resolveAction({
      actionName: "+2 Longsword",
      attackKind: "melee",
      baseAttackBonus: 15,
      enhancementBonus: 2,
      attacks: [
        { label: "Attack 1" },
        { label: "Attack 2" },
        { label: "Attack 3" },
        { label: "Attack 4" },
      ],
      damageInstances: [
        { label: "Longsword", fixedAmount: 18, damageType: "slashing", category: "weapon-base" },
      ],
      target: casterTarget,
      rng: createSequenceRng([10, 10, 10, 10]),
    });

    expect(result.attacks.map((a) => a.finalHpDamage)).toEqual([8, 8, 13, 18]);
    expect(result.totalFinalHpDamage).toBe(47);
    expect(result.cumulativePoolUpdates).toHaveLength(3);
    expect(result.cumulativePoolUpdates.map((p) => p.remainingAfter)).toEqual([15, 5, 0]);
    expect(result.finalTargetDefense?.dr?.[0]?.poolRemaining).toBe(0);

    // Input defense object MUST remain immutable (still 25)
    expect(stoneskinDefense.dr[0]?.poolRemaining).toBe(25);
  });

  it("enforces Incorporeal 50% halving, non-magical immunity, Force 100%, and Ghost Touch 100%", () => {
    const wraithDefense = { incorporeal: true };

    // 1. Non-magical weapon vs Incorporeal -> 0 damage
    const mundane = resolveDamagePipeline({
      instances: [{ label: "Sword", fixedAmount: 18, damageType: "slashing", category: "weapon-base" }],
      targetDefense: wraithDefense,
    });
    expect(mundane.finalHpDamage).toBe(0);

    // 2. +1 magical weapon (14 base + 14 crit + 10 sneak) vs Incorporeal:
    // crit & sneak stripped, base 14 halved -> 7!
    const magicSword = resolveDamagePipeline({
      instances: [
        { label: "Sword", fixedAmount: 14, damageType: "slashing", category: "weapon-base" },
        { label: "Sneak Attack", fixedAmount: 10, damageType: "slashing", category: "precision" },
      ],
      isCritical: true,
      critMultiplier: 2,
      enhancementBonus: 1,
      targetDefense: wraithDefense,
    });
    expect(magicSword.defenseAudit.criticalStripped).toBe(14);
    expect(magicSword.defenseAudit.precisionStripped).toBe(10);
    expect(magicSword.defenseAudit.incorporealReducedTotal).toBe(7);
    expect(magicSword.finalHpDamage).toBe(7);

    // 3. Force spell vs Incorporeal -> 100% full damage (22)
    const forceAttack = resolveDamagePipeline({
      instances: [{ label: "Magic Missile", fixedAmount: 22, damageType: "force", category: "energy" }],
      isSpellOrSupernatural: true,
      targetDefense: wraithDefense,
    });
    expect(forceAttack.defenseAudit.incorporealReducedTotal).toBe(0);
    expect(forceAttack.finalHpDamage).toBe(22);

    // 4. Ghost Touch +1 weapon vs Incorporeal -> 100% full damage including crit & precision (38)
    const ghostTouch = resolveDamagePipeline({
      instances: [
        { label: "Ghost Blade", fixedAmount: 14, damageType: "slashing", category: "weapon-base" },
        { label: "Sneak Attack", fixedAmount: 10, damageType: "slashing", category: "precision" },
      ],
      isCritical: true,
      critMultiplier: 2,
      enhancementBonus: 1,
      traits: ["ghostTouch"],
      targetDefense: wraithDefense,
    });
    expect(ghostTouch.finalHpDamage).toBe(38);
  });

  it("handles Concealment (20%/50%) with Blind-Fight reroll, Touch/FF/CMD targets, and untyped Hardness (RE-019)", () => {
    const blurredTarget: TargetCombatProfile = {
      tokenId: "tok-blur",
      name: "Blurred Duelist",
      ac: 20,
      touchAc: 15,
      flatFootedAc: 16,
      cmd: 24,
      concealmentPercent: 20,
    };

    // Without Blind-Fight: d20=12 (+10=22 >= 20), d100=14 (<=20 -> concealment miss!)
    const missConceal = resolveSingleAttack({
      actionName: "Rapier",
      attackKind: "melee",
      baseAttackBonus: 10,
      damageInstances: [{ fixedAmount: 12, damageType: "piercing", category: "weapon-base" }],
      target: blurredTarget,
      rng: createSequenceRng([12, 14]),
    });
    expect(missConceal.attacks[0]?.hitStatus).toBe("concealment-miss");
    expect(missConceal.attacks[0]?.concealment).toEqual({
      requiredPercent: 20,
      roll: 14,
      blindFightReroll: null,
      missed: true,
    });

    // With Blind-Fight in melee: d20=12 (hit), d100=14 (miss), reroll d100=68 (hit!),
    // and Sneak Attack is suppressed by concealment (CRB p. 68)!
    const blindFightHit = resolveSingleAttack({
      actionName: "Rapier",
      attackKind: "melee",
      baseAttackBonus: 10,
      toggles: { blindFight: true },
      damageInstances: [
        { label: "Rapier", fixedAmount: 12, damageType: "piercing", category: "weapon-base" },
        { label: "Sneak Attack", fixedAmount: 10, damageType: "piercing", category: "precision" },
      ],
      target: blurredTarget,
      rng: createSequenceRng([12, 14, 68]),
    });
    expect(blindFightHit.attacks[0]?.hitStatus).toBe("hit");
    expect(blindFightHit.attacks[0]?.concealment?.blindFightReroll).toBe(68);
    expect(blindFightHit.attacks[0]?.finalHpDamage).toBe(12);

    // Touch AC vs CMD targeting
    const touchHit = resolveSingleAttack({
      actionName: "Shocking Grasp",
      attackKind: "melee-touch",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 18, damageType: "electricity", category: "energy" }],
      target: { ...blurredTarget, concealmentPercent: 0 },
      rng: createSequenceRng([7]), // 7 + 8 = 15 >= Touch AC 15!
    });
    expect(touchHit.attacks[0]?.defenseKind).toBe("touch");
    expect(touchHit.attacks[0]?.hitStatus).toBe("hit");

    const cmdMiss = resolveSingleAttack({
      actionName: "Trip",
      attackKind: "maneuver",
      baseAttackBonus: 10,
      damageInstances: [],
      target: { ...blurredTarget, concealmentPercent: 0 },
      rng: createSequenceRng([13]), // 13 + 10 = 23 < CMD 24 -> miss
    });
    expect(cmdMiss.attacks[0]?.defenseKind).toBe("cmd");
    expect(cmdMiss.attacks[0]?.hitStatus).toBe("miss");

    // RE-019: Hardness reduces untyped damage; bypassed only by actual Adamantine < 20
    const untypedHardness = new DamagePipeline().resolve({
      instances: [{ label: "Sunder", fixedAmount: 16, damageType: "untyped", category: "untyped" }],
      targetDefense: { hardness: 8 },
    });
    expect(untypedHardness.defenseAudit.hardnessApplied).toBe(8);
    expect(untypedHardness.finalHpDamage).toBe(8);
  });

  it("supports graceful zero-target fallback for theater-of-the-mind tables", () => {
    // d20=19 (threat on 19-20), confirm d20=14 (+12 = 26), normal 1d8(6)+8=14, crit preview base 1d8(5)+8=13 + crit 1d8(7)+8=15 = 28
    const result = resolveSingleAttack({
      actionName: "+1 Longsword",
      attackerName: "Seelah",
      attackKind: "melee",
      baseAttackBonus: 12,
      critThreatMin: 19,
      critMultiplier: 2,
      damageInstances: [
        { label: "Longsword", formula: "1d8", flatBonus: 8, damageType: "slashing", category: "weapon-base" },
      ],
      target: null,
      rng: createSequenceRng([19, 14, 6, 5, 7]),
    });

    expect(result.hasTarget).toBe(false);
    expect(result.targetTokenId).toBeNull();
    expect(result.attacks).toHaveLength(1);
    expect(result.attacks[0]?.hitStatus).toBe("untargeted");
    expect(result.attacks[0]?.totalAttack).toBe(31);
    expect(result.attacks[0]?.critConfirm?.total).toBe(26);
    expect(result.attacks[0]?.finalHpDamage).toBe(14);
    expect(result.attacks[0]?.untargetedCritDamage?.finalHpDamage).toBe(28);

    const card = buildAttackChatCardContext(result, { isGM: false });
    expect(card.hasTarget).toBe(false);
    expect(card.targetName).toBeNull();
    expect(card.attacks[0]?.damageHeadline).toBe("14 slashing damage");
    expect(card.attacks[0]?.critPreviewText).toBe("If confirmed: 28 slashing damage");
  });

  it("enforces strict GM Privacy Mode redaction and progressive-disclosure template invariants", () => {
    const secretBoss: TargetCombatProfile = {
      tokenId: "tok-pit-fiend",
      name: "Dread Fiend",
      ac: 38,
      touchAc: 17,
      flatFootedAc: 32,
      concealmentPercent: 20,
      fortificationPercent: 50,
      defense: {
        dr: [
          {
            id: "boss-dr",
            value: 15,
            bypassLogic: "and",
            bypassTraits: ["good", "alchemicalSilver"],
            sourceLabel: "DR 15/good and silver",
          },
        ],
        energyResistance: [
          {
            id: "boss-fire",
            energyType: "fire",
            value: 10,
            sourceLabel: "Resist Fire 10",
          },
        ],
      },
    };

    // d20=18 (+22 = 40 >= AC 38 -> Hit), Concealment d100=75 (>20 -> overcome),
    // Damage: 30 slashing (reduced by DR 15 -> 15) + 12 fire (reduced by ER 10 -> 2) => 17 final HP!
    const resolver = new ActionResolver();
    const result = resolver.resolveSingle({
      actionName: "+2 Flaming Greatsword",
      attackerName: "Amiri",
      attackKind: "melee",
      baseAttackBonus: 22,
      enhancementBonus: 2,
      damageInstances: [
        { label: "Greatsword", fixedAmount: 30, damageType: "slashing", category: "weapon-base" },
        { label: "Flaming", fixedAmount: 12, damageType: "fire", category: "elemental" },
      ],
      onHitConditions: [{ conditionId: "shaken", label: "Shaken", duration: "1 round" }],
      target: secretBoss,
      gmPrivacyMode: true,
      rng: createSequenceRng([18, 75]),
    });

    // Player view: clear Hit + rolled Damage badge, ZERO leaked AC/DR/ER/Concealment numbers!
    const playerCard = resolver.buildCardContext(result, { isGM: false });
    expect(playerCard.gmPrivacyMode).toBe(true);
    expect(playerCard.showDefenseDetails).toBe(false);
    expect(playerCard.attacks[0]?.statusBadge).toBe("Hit");
    expect(playerCard.attacks[0]?.damageHeadline).toBe("42 slashing + fire damage");
    expect(playerCard.attacks[0]?.canApply).toBe(false);
    expect(playerCard.details.defenseMathLines).toEqual([]);
    expect(playerCard.details.poolUpdateLines).toEqual([]);
    expect(playerCard.details.qualitativeLines).toContain("Damage partially reduced");

    const serializedPlayerCard = JSON.stringify(playerCard);
    expect(serializedPlayerCard).not.toContain("AC 38");
    expect(serializedPlayerCard).not.toContain("DR 15");
    expect(serializedPlayerCard).not.toContain("good and silver");
    expect(serializedPlayerCard).not.toContain("Resist Fire 10");
    expect(serializedPlayerCard).not.toContain("20%");
    expect(serializedPlayerCard).not.toContain("50%");
    // Final post-DR HP damage (17) must not leak to player so `42 - 17` cannot reveal DR/ER!
    expect(playerCard.attacks[0]?.finalDamage).toBe(42);

    // GM view: retains exact AC 38, margin +2, DR 15/good and silver, ER 10, and 1-click Apply 17 HP!
    const gmCard = resolver.buildCardContext(result, { isGM: true });
    expect(gmCard.showDefenseDetails).toBe(true);
    expect(gmCard.attacks[0]?.damageHeadline).toBe("17 slashing + fire damage");
    expect(gmCard.attacks[0]?.finalDamage).toBe(17);
    expect(gmCard.attacks[0]?.canApply).toBe(true);
    expect(gmCard.details.attackRollLines.join("\n")).toContain("vs AC 38 (+2)");
    expect(gmCard.details.defenseMathLines.join("\n")).toContain("DR 15/good and silver: -15");
    expect(gmCard.details.defenseMathLines.join("\n")).toContain("Energy Resistance: -10");

    // Verify Clustered Shots direct pipeline helper respects GM Privacy Mode too
    const clusteredPrivate = resolveClusteredDamagePipeline({
      hits: [
        { instances: [{ fixedAmount: 20, damageType: "piercing", category: "weapon-base" }] },
        { instances: [{ fixedAmount: 16, damageType: "piercing", category: "weapon-base" }] },
      ],
      targetDefense: secretBoss.defense,
      gmPrivacyMode: true,
    });
    expect(clusteredPrivate.finalHpDamage).toBe(21); // 36 - 15 once
    expect(clusteredPrivate.gmView.displayedDamage).toBe(21);
    expect(clusteredPrivate.playerView.redacted).toBe(true);
    expect(clusteredPrivate.playerView.displayedDamage).toBe(36);
    expect(clusteredPrivate.playerView.defenseAudit).toBeNull();

    // Progressive Disclosure & Zero Clutter template + CSS structural checks
    const hbsSource = fs.readFileSync(
      path.join(REPO_ROOT, "public/templates/chat/attack-next-card.hbs"),
      "utf8",
    );
    const cssSource = fs.readFileSync(
      path.join(REPO_ROOT, "css/next/chat-cards.css"),
      "utf8",
    );

    // Must have a single quiet <details> disclosure, NEVER expanded (`open`) by default
    expect(hbsSource).toContain('<details class="pf1-next-card__details">');
    expect(hbsSource).not.toMatch(/<details\b[^>]*\bopen\b/i);
    // Must gate NPC defense math behind `showDefenseDetails`
    expect(hbsSource).toContain("{{#if showDefenseDetails}}");
    // Must expose 1-click Apply Damage and Apply Condition actions
    expect(hbsSource).toContain('data-action="applyDamageNext"');
    expect(hbsSource).toContain('data-action="applyConditionNext"');
    // CSS must be cleanly scoped under `.pf1-next-card`
    expect(cssSource).toContain(".pf1-next-card");
    expect(cssSource).toContain(".pf1-next-card__details[open]");
  });

  it("enforces PF1e edge cases: Nat 20 vs AC 50, Manyshot single-arrow crit/precision, invisible Mirror Image ignore, and Uncanny Dodge FF-AC", () => {
    // 1. Natural 20 auto-hits even when +0 vs AC 50 (confirm rolls 10 -> 10 < 50 -> normal hit)
    const nat20Hit = resolveSingleAttack({
      actionName: "Dagger",
      attackKind: "melee",
      baseAttackBonus: 0,
      damageInstances: [{ fixedAmount: 4, damageType: "piercing", category: "weapon-base" }],
      target: { tokenId: "t-ac50", name: "Tarrasque", ac: 50, touchAc: 10, flatFootedAc: 50 },
      rng: createSequenceRng([20, 10]),
    });
    expect(nat20Hit.attacks[0]?.hitStatus).toBe("hit");
    expect(nat20Hit.attacks[0]?.isNaturalTwenty).toBe(true);
    expect(nat20Hit.attacks[0]?.finalHpDamage).toBe(4);

    // 2. Manyshot crit + Sneak Attack (CRB p. 130):
    // Arrow 1 gets ×3 crit (base 10 + 2× crit 20 = 30) + Sneak Attack (12) + Flaming (4) = 46;
    // Arrow 2 gets base (10) + Flaming (4) = 14 (NO crit multiplication, NO Sneak Attack!) => 60 total.
    const manyshotCrit = resolveAction({
      actionName: "+1 Flaming Longbow",
      attackKind: "ranged",
      baseAttackBonus: 14,
      critThreatMin: 20,
      critMultiplier: 3,
      attacks: [{ label: "Manyshot", iterativePenalty: 0, isManyshot: true }],
      damageInstances: [
        { label: "Longbow", fixedAmount: 10, damageType: "piercing", category: "weapon-base" },
        { label: "Sneak Attack", fixedAmount: 12, damageType: "piercing", category: "precision" },
        { label: "Flaming", fixedAmount: 4, damageType: "fire", category: "elemental" },
      ],
      target: { tokenId: "t-bandit", name: "Bandit", ac: 18, touchAc: 12, flatFootedAc: 16 },
      rng: createSequenceRng([20, 10]), // Nat 20 threat, Confirm 10+14=24 >= 18!
    });
    expect(manyshotCrit.attacks[0]?.hitStatus).toBe("critical-hit");
    expect(manyshotCrit.attacks[0]?.damage?.finalHpDamage).toBe(46);
    expect(manyshotCrit.attacks[0]?.manyshotSecondaryDamage?.finalHpDamage).toBe(14);
    expect(manyshotCrit.totalFinalHpDamage).toBe(60);

    // 3. Invisible target ignores Mirror Image (CRB p. 314) and applies 50% concealment instead
    const invisMirror = resolveSingleAttack({
      actionName: "Longsword",
      attackKind: "melee",
      baseAttackBonus: 12,
      damageInstances: [{ fixedAmount: 10, damageType: "slashing", category: "weapon-base" }],
      target: {
        tokenId: "t-invis",
        name: "Invisible Mage",
        ac: 16,
        touchAc: 12,
        flatFootedAc: 14,
        invisible: true,
        mirrorImages: 4,
      },
      rng: createSequenceRng([10, 80]), // d20=10 (+12=22 >= 16), concealment d100=80 (>50 -> hit; NO mirror image roll!)
    });
    expect(invisMirror.attacks[0]?.hitStatus).toBe("hit");
    expect(invisMirror.attacks[0]?.mirrorImage).toBeNull();
    expect(invisMirror.finalMirrorImagesRemaining).toBe(4);
    expect(invisMirror.totalFinalHpDamage).toBe(10);

    // 4. Flat-footed target WITH Uncanny Dodge keeps normal AC (22), not flatFootedAc (16)
    const uncannyDodge = resolveSingleAttack({
      actionName: "Shortsword",
      attackKind: "melee",
      baseAttackBonus: 8,
      damageInstances: [{ fixedAmount: 8, damageType: "piercing", category: "weapon-base" }],
      target: {
        tokenId: "t-rogue",
        name: "Uncanny Rogue",
        ac: 22,
        touchAc: 16,
        flatFootedAc: 16,
        isFlatFooted: true,
        hasUncannyDodge: true,
      },
      rng: createSequenceRng([10]), // 10 + 8 = 18 (< AC 22, would have hit FF 16)
    });
    expect(uncannyDodge.attacks[0]?.hitStatus).toBe("miss");
    expect(uncannyDodge.attacks[0]?.targetDefenseValue).toBe(22);

    // 5. Fortification blocks non-crit Sneak Attack too (CRB p. 469) + negative damage modifier min-1 floor
    const fortSneak = resolveSingleAttack({
      actionName: "Dagger",
      attackKind: "melee",
      baseAttackBonus: 10,
      damageInstances: [
        { label: "Dagger", formula: "1d4", flatBonus: 0, damageType: "piercing", category: "weapon-base" },
        { label: "Sneak Attack", fixedAmount: 14, damageType: "piercing", category: "precision" },
      ],
      damageModifiers: [
        { target: "damage", bonusType: "penalty", value: -3, sourceTag: "cond:sickened", sourceLabel: "Sickened" },
      ],
      target: {
        tokenId: "t-fort",
        name: "Armored Guard",
        ac: 15,
        touchAc: 10,
        flatFootedAc: 15,
        fortificationPercent: 75,
      },
      rng: createSequenceRng([10, 40, 2]), // d20=10 (hit), fort d100=40 (<=75 -> blocks sneak!), 1d4=2 - 3 -> min 1!
    });
    expect(fortSneak.attacks[0]?.fortification?.negated).toBe(true);
    expect(fortSneak.totalFinalHpDamage).toBe(1);
  });

  it("evaluates Incorporeal critical immunity per slot so a Ghost Touch arrow crits while a mundane arrow stays crit-immune", () => {
    const ghostTarget: TargetCombatProfile = {
      tokenId: "tok-ghost",
      name: "Shadow",
      ac: 14,
      touchAc: 14,
      flatFootedAc: 12,
      defense: { incorporeal: true },
    };

    const result = resolveAction({
      actionName: "Longbow",
      attackKind: "ranged",
      baseAttackBonus: 10,
      critThreatMin: 20,
      critMultiplier: 3,
      enhancementBonus: 1,
      traits: ["piercing", "magic"],
      damageInstances: [
        { label: "Longbow", fixedAmount: 8, damageType: "piercing", category: "weapon-base", multiplyOnCrit: true },
      ],
      attacks: [
        { label: "Attack 1 (Ghost Touch)", iterativePenalty: 0, traits: ["piercing", "magic", "ghostTouch"], enhancementBonus: 1, isMagical: true },
        { label: "Attack 2 (Magic)", iterativePenalty: -5, traits: ["piercing", "magic"], enhancementBonus: 1, isMagical: true },
      ],
      target: ghostTarget,
      // Slot 0: nat 20 (threat), confirm 15 (+10=25 >= 14 -> crit! 3*8 = 24 full damage vs incorporeal)
      // Slot 1: nat 20 (threat, immune-critical -> NO confirm roll consumed!), 8 halved to 4 vs incorporeal
      rng: createSequenceRng([20, 15, 20]),
    });

    expect(result.attacks[0]?.hitStatus).toBe("critical-hit");
    expect(result.attacks[0]?.critConfirm?.confirmed).toBe(true);
    expect(result.attacks[0]?.finalHpDamage).toBe(24);

    expect(result.attacks[1]?.hitStatus).toBe("hit");
    expect(result.attacks[1]?.critConfirm?.confirmed).toBe(false);
    expect(result.attacks[1]?.critConfirm?.blockedReason).toBe("immune-critical");
    expect(result.attacks[1]?.finalHpDamage).toBe(4);
  });

  it("applies damageBonusDelta to fixedAmount damage instances and preserves an explicit manyshotSecondaryDamageBonusDelta of 0", () => {
    const target: TargetCombatProfile = {
      tokenId: "tok-dummy",
      name: "Practice Dummy",
      ac: 10,
      touchAc: 10,
      flatFootedAc: 10,
    };

    const result = resolveAction({
      actionName: "Longbow",
      attackKind: "ranged",
      baseAttackBonus: 8,
      damageInstances: [
        { label: "Longbow", fixedAmount: 10, damageType: "piercing", category: "weapon-base", multiplyOnCrit: true },
      ],
      attacks: [
        {
          label: "Attack 1 (2x)",
          iterativePenalty: 0,
          isManyshot: true,
          damageBonusDelta: -2,
          manyshotSecondaryDamageBonusDelta: 0,
        },
      ],
      target,
      rng: createSequenceRng([12]),
    });

    expect(result.attacks[0]?.damage?.totalRawDamage).toBe(8);
    expect(result.attacks[0]?.manyshotSecondaryDamage?.totalRawDamage).toBe(10);
    expect(result.totalFinalHpDamage).toBe(18);
  });

  it("applies damageBonusDelta to the weapon-base instance even when it is not at index 0", () => {
    const target: TargetCombatProfile = {
      tokenId: "tok-dummy-order",
      name: "Practice Dummy",
      ac: 10,
      touchAc: 10,
      flatFootedAc: 10,
    };

    const result = resolveAction({
      actionName: "Flaming Bow",
      attackKind: "ranged",
      baseAttackBonus: 8,
      damageInstances: [
        { label: "Flaming", fixedAmount: 5, damageType: "fire", category: "elemental", multiplyOnCrit: false },
        { label: "Longbow", fixedAmount: 10, damageType: "piercing", category: "weapon-base", multiplyOnCrit: true },
      ],
      attacks: [{ label: "Attack 1", iterativePenalty: 0, damageBonusDelta: -2 }],
      target,
      rng: createSequenceRng([12]),
    });

    const fireLine = result.attacks[0]?.damage?.auditLines.find((l) => l.damageType === "fire");
    const pierceLine = result.attacks[0]?.damage?.auditLines.find((l) => l.damageType === "piercing");
    expect(fireLine?.rawAmount).toBe(5);
    expect(pierceLine?.rawAmount).toBe(8);
  });
});
