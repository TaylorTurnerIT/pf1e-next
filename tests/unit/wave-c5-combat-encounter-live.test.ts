import { describe, expect, it } from "vitest";
import { resolveDamage } from "../../module/engine/resistance-dr";
import {
  resolveClusteredDamagePipeline,
  resolveDamagePipeline,
} from "../../module/combat-next/damage-pipeline";
import {
  createSequenceRng,
  resolveAction,
} from "../../module/combat-next/action-resolver";
import {
  buildTargetCombatProfileFromToken,
  extractActorDefenses,
} from "../../module/combat-next/target-defense-adapter";
import {
  applyEncounterTweak,
  evaluateEncounterBalance,
  type EncounterMonsterProfile,
  type EncounterTweakSpec,
  type PartyMemberProfile,
} from "../../module/combat-next/encounter-tuner";

function makeParty(overrides: Partial<PartyMemberProfile> = {}): PartyMemberProfile[] {
  return [
    {
      id: "pc-fighter",
      name: "Valeros",
      level: 6,
      role: "frontliner",
      hp: 60,
      ac: 21,
      touchAc: 12,
      flatFootedAc: 19,
      saves: { fort: 8, ref: 4, will: 3 },
      dpr: 24,
      perception: 7,
      initiative: 3,
      damageTypes: ["slashing"],
      ...overrides,
    },
    {
      id: "pc-cleric",
      name: "Kyra",
      level: 6,
      role: "support",
      hp: 48,
      ac: 20,
      touchAc: 11,
      flatFootedAc: 19,
      saves: { fort: 7, ref: 3, will: 8 },
      dpr: 10,
      healingPerRound: 14,
      perception: 8,
      initiative: 1,
      damageTypes: ["bludgeoning"],
    },
  ];
}

function makeBaseMonster(overrides: Partial<EncounterMonsterProfile> = {}): EncounterMonsterProfile {
  return {
    id: "m-base",
    name: "Ogre",
    cr: 6,
    hp: 60,
    ac: 18,
    touchAc: 11,
    flatFootedAc: 17,
    saves: { fort: 8, ref: 4, will: 4 },
    attackBonus: 11,
    damagePerHit: 12,
    attacksPerRound: 2,
    initiative: 1,
    specialAbilities: [
      {
        name: "Roar",
        save: "will",
        dc: 15,
        kind: "fear",
        avgDamage: 10,
      },
    ],
    ...overrides,
  };
}

function makeTemplateTweak(
  templateName: NonNullable<EncounterTweakSpec["templateName"]>,
): EncounterTweakSpec {
  return {
    id: `tpl-${templateName.toLowerCase()}`,
    kind: "apply-advanced-template",
    label: `Apply ${templateName} template`,
    direction: "escalate",
    complexityCost: 1,
    description: `Apply ${templateName} template`,
    templateName,
  };
}

describe("Wave C5 — Swarm Defenses & Regeneration Suppression (resistance-dr + damage-pipeline)", () => {
  it("Fine & Diminutive swarms take 0 weapon/crit/precision damage and 1.5x AoE Fireball damage", () => {
    const fineWeapon = resolveDamage(
      {
        isWeaponAttack: true,
        parts: [
          { amount: 12, damageType: "slashing", label: "Longsword" },
          { amount: 12, damageType: "slashing", isCritBonus: true, label: "Crit Bonus" },
          { amount: 7, damageType: "slashing", isPrecision: true, label: "Sneak Attack" },
        ],
      },
      { swarmSize: "fine" },
    );

    expect(fineWeapon.finalHpDamage).toBe(0);
    expect(fineWeapon.criticalStripped).toBe(12);
    expect(fineWeapon.precisionStripped).toBe(7);
    expect(fineWeapon.swarmAdjustedTotal).toBe(-12);
    expect(fineWeapon.partBreakdowns[0]?.notes).toContain("swarm immune to weapon damage");
    expect(fineWeapon.partBreakdowns[1]?.notes).toContain("immune to critical hits (swarm)");
    expect(fineWeapon.partBreakdowns[2]?.notes).toContain("immune to precision damage (swarm)");

    const diminutiveWeapon = resolveDamage(
      {
        parts: [{ amount: 15, damageType: "piercing" }],
      },
      { swarmSize: "diminutive" },
    );
    expect(diminutiveWeapon.finalHpDamage).toBe(0);
    expect(diminutiveWeapon.swarmAdjustedTotal).toBe(-15);
    expect(diminutiveWeapon.partBreakdowns[0]?.notes).toContain("swarm immune to weapon damage");

    const fineFireball = resolveDamage(
      {
        isAreaEffect: true,
        parts: [{ amount: 20, damageType: "fire", label: "Fireball" }],
      },
      { swarmSize: "fine" },
    );
    expect(fineFireball.finalHpDamage).toBe(30);
    expect(fineFireball.swarmAdjustedTotal).toBe(10);
    expect(fineFireball.partBreakdowns[0]?.notes).toContain("swarm +50% AoE damage");

    // Non-AoE weapon attack with flaming rider: physical blocked (0), energy rider still deals damage.
    const flamingSword = resolveDamage(
      {
        isWeaponAttack: true,
        parts: [
          { amount: 10, damageType: "slashing" },
          { amount: 6, damageType: "fire" },
        ],
      },
      { swarmSize: "fine" },
    );
    expect(flamingSword.finalHpDamage).toBe(6);
    expect(flamingSword.swarmAdjustedTotal).toBe(-10);
  });

  it("applies ER before Swarm +50% AoE amplification and yields 0 if ER absorbs all AoE damage", () => {
    const partial = resolveDamage(
      {
        isAreaEffect: true,
        parts: [{ amount: 20, damageType: "fire" }],
      },
      {
        swarmSize: "fine",
        energyResistance: [{ energyType: "fire", value: 10 }],
      },
    );
    expect(partial.energyResistedTotal).toBe(10);
    expect(partial.finalHpDamage).toBe(15);
    expect(partial.swarmAdjustedTotal).toBe(5);

    const absorbed = resolveDamage(
      {
        isAreaEffect: true,
        parts: [{ amount: 10, damageType: "fire" }],
      },
      {
        swarmSize: "fine",
        energyResistance: [{ energyType: "fire", value: 20 }],
      },
    );
    expect(absorbed.finalHpDamage).toBe(0);
    expect(absorbed.swarmAdjustedTotal).toBe(0);
    expect(absorbed.partBreakdowns[0]?.notes).not.toContain("swarm +50% AoE damage");
  });

  it("Tiny swarm halves weapon damage (10 -> 5), strips crit/precision, and takes 1.5x AoE damage", () => {
    const tinyWeapon = resolveDamage(
      {
        isWeaponAttack: true,
        parts: [
          { amount: 10, damageType: "slashing" },
          { amount: 10, damageType: "slashing", isCritBonus: true },
          { amount: 6, damageType: "slashing", isPrecision: true },
        ],
      },
      { swarmSize: "tiny" },
    );
    expect(tinyWeapon.finalHpDamage).toBe(5);
    expect(tinyWeapon.criticalStripped).toBe(10);
    expect(tinyWeapon.precisionStripped).toBe(6);
    expect(tinyWeapon.swarmAdjustedTotal).toBe(-5);
    expect(tinyWeapon.partBreakdowns[0]?.notes).toContain("tiny swarm halves weapon damage");

    const tinyAoE = resolveDamage(
      {
        isAreaEffect: true,
        parts: [{ amount: 11, damageType: "fire" }],
      },
      { swarmSize: "tiny" },
    );
    expect(tinyAoE.finalHpDamage).toBe(16);
    expect(tinyAoE.swarmAdjustedTotal).toBe(5);

    // Bestiary p. 315: Tiny swarm takes FULL damage from bludgeoning weapons, Fine remains immune (0).
    const tinyBludgeoning = resolveDamage(
      {
        isWeaponAttack: true,
        parts: [{ amount: 10, damageType: "bludgeoning" }],
      },
      { swarmSize: "tiny" },
    );
    expect(tinyBludgeoning.finalHpDamage).toBe(10);
    expect(tinyBludgeoning.swarmAdjustedTotal).toBe(0);

    const fineBludgeoning = resolveDamage(
      {
        isWeaponAttack: true,
        parts: [{ amount: 10, damageType: "bludgeoning" }],
      },
      { swarmSize: "fine" },
    );
    expect(fineBludgeoning.finalHpDamage).toBe(0);
    expect(fineBludgeoning.swarmAdjustedTotal).toBe(-10);

    // Explicit isWeaponAttack: false skips swarm weapon immunity/halving.
    const nonWeaponPhysical = resolveDamage(
      {
        isWeaponAttack: false,
        parts: [{ amount: 10, damageType: "bludgeoning" }],
      },
      { swarmSize: "fine" },
    );
    expect(nonWeaponPhysical.finalHpDamage).toBe(10);
    expect(nonWeaponPhysical.swarmAdjustedTotal).toBe(0);
  });

  it("propagates Swarm rules cleanly through resolveDamagePipeline", () => {
    const weaponRes = resolveDamagePipeline({
      instances: [
        { label: "Shortsword", damageType: "piercing", category: "weapon-base", fixedAmount: 8 },
        { label: "Sneak Attack", damageType: "piercing", category: "precision", fixedAmount: 7 },
      ],
      isCritical: true,
      critMultiplier: 2,
      isWeaponAttack: true,
      targetDefense: { swarmSize: "fine" },
    });
    expect(weaponRes.finalHpDamage).toBe(0);
    expect(weaponRes.defenseAudit.criticalStripped).toBe(8);
    expect(weaponRes.defenseAudit.precisionStripped).toBe(7);
    expect(weaponRes.defenseAudit.swarmAdjustedTotal).toBe(-8);

    const aoeRes = resolveDamagePipeline({
      instances: [
        { label: "Burning Hands", damageType: "fire", category: "energy", fixedAmount: 14 },
      ],
      isAreaEffect: true,
      targetDefense: { swarmSize: "tiny" },
    });
    expect(aoeRes.finalHpDamage).toBe(21);
    expect(aoeRes.defenseAudit.swarmAdjustedTotal).toBe(7);

    // GM Privacy Mode emits qualitative notes without leaking exact swarm math.
    const privateTinyHalved = resolveDamagePipeline({
      instances: [
        { label: "Longsword", damageType: "slashing", category: "weapon-base", fixedAmount: 10 },
      ],
      isWeaponAttack: true,
      gmPrivacyMode: true,
      targetDefense: { swarmSize: "tiny" },
    });
    expect(privateTinyHalved.playerView.defenseAudit).toBeNull();
    expect(privateTinyHalved.playerView.qualitativeNotes).toContain("Damage partially reduced");

    const privateSwarmAoE = resolveDamagePipeline({
      instances: [
        { label: "Fireball", damageType: "fire", category: "energy", fixedAmount: 14 },
      ],
      isAreaEffect: true,
      gmPrivacyMode: true,
      targetDefense: { swarmSize: "fine" },
    });
    expect(privateSwarmAoE.playerView.defenseAudit).toBeNull();
    expect(privateSwarmAoE.playerView.qualitativeNotes).toContain("Target appears vulnerable");
  });

  it("enforces Troll regeneration suppression rules (positive & adversarial negative boundaries)", () => {
    const troll = {
      regeneration: { amount: 5, suppressedBy: ["fire", "acid"] },
    };

    // Positive: fire > 0 suppresses
    const fireHit = resolveDamage(
      { parts: [{ amount: 8, damageType: "fire" }] },
      troll,
    );
    expect(fireHit.finalHpDamage).toBe(8);
    expect(fireHit.regenerationSuppressed).toBe(true);
    expect(fireHit.regenerationSuppressedBy).toEqual(["fire"]);

    // Negative: physical slashing hit does NOT suppress
    const slashHit = resolveDamage(
      { parts: [{ amount: 14, damageType: "slashing" }] },
      troll,
    );
    expect(slashHit.finalHpDamage).toBe(14);
    expect(slashHit.regenerationSuppressed).toBe(false);
    expect(slashHit.regenerationSuppressedBy).toEqual([]);

    // Negative boundary: fire completely absorbed to 0 by Fire Resistance 20 does NOT suppress!
    const blockedFire = resolveDamage(
      { parts: [{ amount: 12, damageType: "fire" }] },
      {
        regeneration: { amount: 5, suppressedBy: ["fire", "acid"] },
        energyResistance: [{ energyType: "fire", value: 20 }],
      },
    );
    expect(blockedFire.finalHpDamage).toBe(0);
    expect(blockedFire.regenerationSuppressed).toBe(false);
    expect(blockedFire.regenerationSuppressedBy).toEqual([]);

    // Negative boundary: flaming sword whose fire part is fully resisted does NOT suppress via slashing!
    const flamingResisted = resolveDamage(
      {
        parts: [
          { amount: 10, damageType: "slashing" },
          { amount: 5, damageType: "fire" },
        ],
      },
      {
        regeneration: { amount: 5, suppressedBy: ["fire", "acid"] },
        energyResistance: [{ energyType: "fire", value: 10 }],
      },
    );
    expect(flamingResisted.finalHpDamage).toBe(10);
    expect(flamingResisted.regenerationSuppressed).toBe(false);

    // Positive trait match: silver normalized to alchemicalSilver suppresses regen/silver
    const silverHit = resolveDamage(
      {
        traits: ["silver"],
        parts: [{ amount: 9, damageType: "slashing" }],
      },
      {
        regeneration: { amount: 5, suppressedBy: ["good", "alchemical silver"] },
      },
    );
    expect(silverHit.regenerationSuppressed).toBe(true);
    expect(silverHit.regenerationSuppressedBy).toEqual(["alchemicalSilver"]);

    // Negative boundary: +5 weapon enhancement bonus alone does NOT falsely suppress regen/good
    const plusFiveNoTrait = resolveDamage(
      {
        enhancementBonus: 5,
        parts: [{ amount: 10, damageType: "slashing" }],
      },
      {
        regeneration: { amount: 5, suppressedBy: ["good"] },
      },
    );
    expect(plusFiveNoTrait.regenerationSuppressed).toBe(false);

    // C3-01 negative: Flaming Silver Longsword where physical is blocked to 0 (DR/Fine swarm)
    // and only fire survives must NOT suppress regeneration/silver!
    const flamingSilverBlocked = resolveDamage(
      {
        isWeaponAttack: true,
        traits: ["silver", "good"],
        parts: [
          { amount: 8, damageType: "slashing" },
          { amount: 6, damageType: "fire" },
        ],
      },
      {
        swarmSize: "fine",
        regeneration: { amount: 5, suppressedBy: ["silver", "good"] },
      },
    );
    expect(flamingSilverBlocked.finalHpDamage).toBe(6);
    expect(flamingSilverBlocked.regenerationSuppressed).toBe(false);
    expect(flamingSilverBlocked.regenerationSuppressedBy).toEqual([]);
  });

  it("propagates regeneration suppression through resolveClusteredDamagePipeline", () => {
    const trollWithDr = {
      dr: [{ value: 5, bypassLogic: "none" as const, bypassTraits: [] }],
      regeneration: { amount: 5, suppressedBy: ["fire", "acid"] },
      energyResistance: [{ energyType: "fire", value: 5 }],
    };

    // Clustered shots where arrow 2 deals fire > 5 (post-ER fire > 0) -> suppressed!
    const suppressedCluster = resolveClusteredDamagePipeline({
      targetDefense: trollWithDr,
      hits: [
        {
          hitLabel: "Arrow 1",
          instances: [{ label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 10 }],
        },
        {
          hitLabel: "Arrow 2 (Flaming)",
          instances: [
            { label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 8 },
            { label: "Flaming", damageType: "fire", category: "energy", fixedAmount: 9 },
          ],
        },
      ],
    });
    expect(suppressedCluster.finalHpDamage).toBe((10 + 8 - 5) + (9 - 5));
    expect(suppressedCluster.resolution.regenerationSuppressed).toBe(true);
    expect(suppressedCluster.defenseAudit.regenerationSuppressed).toBe(true);
    expect(suppressedCluster.defenseAudit.regenerationSuppressedBy).toEqual(["fire"]);

    // Negative: all fire arrows completely blocked by Fire Resistance 5 -> NOT suppressed!
    const blockedCluster = resolveClusteredDamagePipeline({
      targetDefense: trollWithDr,
      hits: [
        {
          hitLabel: "Arrow 1",
          instances: [
            { label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 10 },
            { label: "Flaming", damageType: "fire", category: "energy", fixedAmount: 4 },
          ],
        },
      ],
    });
    expect(blockedCluster.resolution.regenerationSuppressed).toBe(false);
    expect(blockedCluster.defenseAudit.regenerationSuppressed).toBe(false);
    expect(blockedCluster.defenseAudit.regenerationSuppressedBy).toEqual([]);

    // C3-01 positive: per-hit trait (silver arrow) in Clustered Shots suppresses regeneration/silver!
    const silverCluster = resolveClusteredDamagePipeline({
      targetDefense: {
        dr: [{ value: 5, bypassLogic: "none", bypassTraits: [] }],
        regeneration: { amount: 5, suppressedBy: ["alchemicalSilver"] },
      },
      hits: [
        {
          hitLabel: "Arrow 1 (Mundane)",
          instances: [{ label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 6 }],
        },
        {
          hitLabel: "Arrow 2 (Silver)",
          traits: ["silver"],
          instances: [{ label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 8 }],
        },
      ],
    });
    expect(silverCluster.finalHpDamage).toBe(9);
    expect(silverCluster.resolution.regenerationSuppressed).toBe(true);
    expect(silverCluster.defenseAudit.regenerationSuppressed).toBe(true);
    expect(silverCluster.defenseAudit.regenerationSuppressedBy).toEqual(["alchemicalSilver"]);

    // C3-01 negative: top-level weapon silver trait does NOT leak into surviving energy rider
    const leakedCluster = resolveClusteredDamagePipeline({
      isWeaponAttack: true,
      traits: ["silver", "good"],
      targetDefense: {
        dr: [{ value: 20, bypassLogic: "none", bypassTraits: [] }],
        regeneration: { amount: 5, suppressedBy: ["alchemicalSilver", "good"] },
      },
      hits: [
        {
          hitLabel: "Arrow 1",
          instances: [
            { label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 8 },
            { label: "Flaming", damageType: "fire", category: "energy", fixedAmount: 6 },
          ],
        },
      ],
    });
    expect(leakedCluster.finalHpDamage).toBe(6);
    expect(leakedCluster.resolution.regenerationSuppressed).toBe(false);
    expect(leakedCluster.defenseAudit.regenerationSuppressedBy).toEqual([]);
  });
});

describe("Wave C5 — Expanded Templates & UMR Threat Diagnostics (encounter-tuner)", () => {
  it("applies Giant, Celestial, Fiendish, Skeleton, and Zombie templates accurately without mutating source", () => {
    const base = makeBaseMonster();
    const snapshot = structuredClone(base);

    // Giant template (Bestiary p. 295: +3 NA, -1 size, -1 Dex -> AC +1, touch -2, flat-footed +2)
    // Giant (+4 Str, +4 Con) raises Str/Con-based DCs by +2, NOT Will/Fear DCs!
    const giantBase = makeBaseMonster({
      specialAbilities: [
        { name: "Roar", save: "will", dc: 15, kind: "fear", avgDamage: 10 },
        { name: "Poison Spit", save: "fort", dc: 15, kind: "debuff", abilityKey: "con" },
      ],
    });
    const [giant] = applyEncounterTweak([giantBase], makeTemplateTweak("Giant"));
    expect(giant!.name).toBe("Giant Ogre");
    expect(giant!.cr).toBe(7);
    expect(giant!.hp).toBe(75);
    expect(giant!.ac).toBe(19);
    expect(giant!.touchAc).toBe(9);
    expect(giant!.flatFootedAc).toBe(19);
    expect(giant!.attackBonus).toBe(12);
    expect(giant!.damagePerHit).toBe(14);
    expect(giant!.saves).toEqual({ fort: 10, ref: 3, will: 4 });
    expect(giant!.specialAbilities![0]!.dc).toBe(15);
    expect(giant!.specialAbilities![1]!.dc).toBe(17);

    // Celestial template (CR 6 -> CR 7, DR 5/evil, ER acid/cold/electricity 10, SR 12)
    const [celestial] = applyEncounterTweak([base], makeTemplateTweak("Celestial"));
    expect(celestial!.name).toBe("Celestial Ogre");
    expect(celestial!.cr).toBe(7);
    expect(celestial!.dr).toEqual([{ value: 5, bypass: "evil" }]);
    expect(celestial!.energyResistances).toEqual({ acid: 10, cold: 10, electricity: 10 });
    expect(celestial!.sr).toBe(12);

    // Celestial high-CR tier (CR 11 -> CR 12, DR 10/evil, ER 15, SR 17)
    const [celestialHigh] = applyEncounterTweak([makeBaseMonster({ cr: 11 })], makeTemplateTweak("Celestial"));
    expect(celestialHigh!.cr).toBe(12);
    expect(celestialHigh!.dr).toEqual([{ value: 10, bypass: "evil" }]);
    expect(celestialHigh!.energyResistances).toEqual({ acid: 15, cold: 15, electricity: 15 });
    expect(celestialHigh!.sr).toBe(17);

    // Celestial low-CR tier (CR 3 -> CR 3, no DR, ER 5, SR 8)
    const [celestialLow] = applyEncounterTweak([makeBaseMonster({ cr: 3 })], makeTemplateTweak("Celestial"));
    expect(celestialLow!.cr).toBe(3);
    expect(celestialLow!.dr).toBeUndefined();
    expect(celestialLow!.energyResistances).toEqual({ acid: 5, cold: 5, electricity: 5 });
    expect(celestialLow!.sr).toBe(8);

    // Fiendish template preserves higher existing DR/ER/SR and normalizes existing ER keys (non-stacking max)
    const fiendBase = makeBaseMonster({
      dr: [{ value: 10, bypass: "good" }],
      energyResistances: { Fire: 20, electric: 12 },
      sr: 18,
    });
    const [fiendish] = applyEncounterTweak([fiendBase], makeTemplateTweak("Fiendish"));
    expect(fiendish!.name).toBe("Fiendish Ogre");
    expect(fiendish!.cr).toBe(7);
    expect(fiendish!.dr).toEqual([{ value: 10, bypass: "good" }]);
    expect(fiendish!.energyResistances).toEqual({ fire: 20, electricity: 12, cold: 10 });
    expect(fiendish!.sr).toBe(18);

    // Celestial normalizes { electric: 15 } instead of keeping duplicate keys
    const [celestialNorm] = applyEncounterTweak(
      [makeBaseMonster({ energyResistances: { electric: 15 } })],
      makeTemplateTweak("Celestial"),
    );
    expect(celestialNorm!.energyResistances).toEqual({ acid: 10, cold: 10, electricity: 15 });

    // Skeleton template (CR 6 -> 5, DR 5/bludgeoning, cold + undead immunities)
    const [skeleton] = applyEncounterTweak([base], makeTemplateTweak("Skeleton"));
    expect(skeleton!.name).toBe("Skeleton Ogre");
    expect(skeleton!.cr).toBe(5);
    expect(skeleton!.hp).toBe(45);
    expect(skeleton!.ac).toBe(20);
    expect(skeleton!.saves).toEqual({ fort: 6, ref: 5, will: 6 });
    expect(skeleton!.dr).toEqual([{ value: 5, bypass: "bludgeoning" }]);
    expect(skeleton!.immunities).toContain("cold");
    expect(skeleton!.immunities).toContain("mind-affecting");

    // Zombie template (CR 6 -> 5, DR 5/slashing, staggered 1 attack/round, no cold immunity)
    const [zombie] = applyEncounterTweak([base], makeTemplateTweak("Zombie"));
    expect(zombie!.name).toBe("Zombie Ogre");
    expect(zombie!.cr).toBe(5);
    expect(zombie!.attacksPerRound).toBe(1);
    expect(zombie!.initiative).toBe(0);
    expect(zombie!.saves).toEqual({ fort: 7, ref: 3, will: 6 });
    expect(zombie!.dr).toEqual([{ value: 5, bypass: "slashing" }]);
    expect(zombie!.immunities).toContain("mind-affecting");
    expect(zombie!.immunities).not.toContain("cold");

    // Source object was never mutated
    expect(base).toEqual(snapshot);
  });

  it("emits actionable UMR threat warnings for Regeneration, Swarm, Incorporeal, Energy Drain, and Frightful Presence", () => {
    const plainReport = evaluateEncounterBalance(
      makeParty(),
      [makeBaseMonster({ specialAbilities: [] })],
      { trials: 60, seed: 7, includeTweakSuggestions: false },
    );
    const umrVectors = new Set(["regeneration", "swarm", "incorporeal", "energy-drain", "frightful-presence"]);
    expect(plainReport.threatWarnings.filter((w) => umrVectors.has(w.vector))).toEqual([]);

    const umrMonster = makeBaseMonster({
      name: "Dread Amalgam",
      hasRegeneration: { amount: 5, suppressedBy: ["fire", "acid"] },
      swarmSize: "fine",
      isIncorporeal: true,
      hasEnergyDrain: true,
      hasFrightfulPresence: true,
      specialAbilities: [],
    });

    // Party without fire/acid -> HIGH regeneration warning
    const reportNoFire = evaluateEncounterBalance(
      makeParty({ damageTypes: ["slashing"] }),
      [umrMonster],
      { trials: 60, seed: 7, includeTweakSuggestions: false },
    );
    const regenHigh = reportNoFire.threatWarnings.find((w) => w.vector === "regeneration");
    expect(regenHigh?.severity).toBe("HIGH");
    expect(regenHigh?.message).toContain("Regeneration 5");
    expect(regenHigh?.message).toContain("fire or acid");

    const swarmWarn = reportNoFire.threatWarnings.find((w) => w.vector === "swarm");
    expect(swarmWarn?.severity).toBe("HIGH");
    expect(swarmWarn?.message).toContain("immune to weapon damage");

    const incorpWarn = reportNoFire.threatWarnings.find((w) => w.vector === "incorporeal");
    expect(incorpWarn?.severity).toBe("HIGH");
    expect(incorpWarn?.message).toContain("ghost touch");

    const drainWarn = reportNoFire.threatWarnings.find((w) => w.vector === "energy-drain");
    expect(drainWarn?.severity).toBe("HIGH");
    expect(drainWarn?.message).toContain("negative levels");

    const frightWarn = reportNoFire.threatWarnings.find((w) => w.vector === "frightful-presence");
    expect(frightWarn?.severity).toBe("MODERATE");
    expect(frightWarn?.message).toContain("Frightful Presence");

    // Party WITH fire damage + tiny swarm -> MODERATE severity for both
    const reportWithFire = evaluateEncounterBalance(
      makeParty({ damageTypes: ["fire"] }),
      [makeBaseMonster({ hasRegeneration: { amount: 5, suppressedBy: ["fire"] }, swarmSize: "tiny", specialAbilities: [] })],
      { trials: 60, seed: 7, includeTweakSuggestions: false },
    );
    expect(reportWithFire.threatWarnings.find((w) => w.vector === "regeneration")?.severity).toBe("MODERATE");
    expect(reportWithFire.threatWarnings.find((w) => w.vector === "swarm")?.severity).toBe("MODERATE");
    expect(reportWithFire.threatWarnings.find((w) => w.vector === "swarm")?.message).toContain("halves weapon damage");
  });
});

describe("Wave C5 Stage-2 — Live target-defense-adapter Swarm & Regeneration extraction + resolveAction()", () => {
  it("extracts swarmSize strictly for swarms (creatureSubtypes or active Swarm traits item) and never non-swarm Fine/Tiny actors", () => {
    const waspSwarmToken = {
      id: "tok-wasp",
      name: "Wasp Swarm",
      actor: {
        id: "act-wasp",
        name: "Wasp Swarm",
        items: [{ name: "Swarm traits", type: "feat", system: { disabled: false } }],
        system: {
          attributes: { ac: { normal: { total: 15 }, touch: { total: 15 }, flatFooted: { total: 14 } } },
          traits: { size: "dim" },
        },
      },
    };
    const waspProfile = buildTargetCombatProfileFromToken(waspSwarmToken)!;
    expect(waspProfile.defense?.swarmSize).toBe("diminutive");

    const tinySwarmToken = {
      id: "tok-rat",
      name: "Rat Swarm",
      actor: {
        id: "act-rat",
        name: "Rat Swarm",
        items: [],
        system: {
          attributes: { ac: { normal: { total: 14 }, touch: { total: 14 }, flatFooted: { total: 12 } } },
          traits: {
            size: "tiny",
            creatureSubtypes: { total: new Set(["swarm"]) },
          },
        },
      },
    };
    expect(buildTargetCombatProfileFromToken(tinySwarmToken)!.defense?.swarmSize).toBe("tiny");

    // Non-swarm Fine fairy / Tiny cat must NOT get swarmSize
    const nonSwarmTiny = {
      id: "tok-cat",
      name: "Housecat",
      actor: {
        id: "act-cat",
        name: "Housecat",
        items: [],
        system: {
          attributes: { ac: { normal: { total: 14 }, touch: { total: 14 }, flatFooted: { total: 12 } } },
          traits: { size: "fine", creatureTypes: { total: new Set(["animal"]) } },
        },
      },
    };
    expect(buildTargetCombatProfileFromToken(nonSwarmTiny)!.defense?.swarmSize).toBeUndefined();

    // Disabled Swarm traits item must NOT trigger swarmSize
    const disabledSwarm = {
      id: "tok-disabled-swarm",
      name: "Inactive Swarm",
      actor: {
        id: "act-disabled-swarm",
        name: "Inactive Swarm",
        items: [{ name: "Swarm traits", type: "feat", system: { disabled: true } }],
        system: {
          attributes: { ac: { normal: { total: 10 }, touch: { total: 10 }, flatFooted: { total: 10 } } },
          traits: { size: "fine" },
        },
      },
    };
    expect(buildTargetCombatProfileFromToken(disabledSwarm)!.defense?.swarmSize).toBeUndefined();

    // S2-01: Live Foundry v14 prepared `system.traits.size` objects `{ base, value }`
    const preparedDimSwarm = {
      id: "tok-v14-dim",
      name: "Wasp Swarm (v14)",
      actor: {
        id: "act-v14-dim",
        name: "Wasp Swarm (v14)",
        items: [{ name: "Swarm traits", type: "feat", system: { disabled: false } }],
        system: {
          attributes: { ac: { normal: { total: 15 }, touch: { total: 15 }, flatFooted: { total: 14 } } },
          traits: { size: { base: "dim", value: 1 } },
        },
      },
    };
    expect(buildTargetCombatProfileFromToken(preparedDimSwarm)!.defense?.swarmSize).toBe("diminutive");

    const preparedTinySwarm = {
      id: "tok-v14-tiny",
      name: "Rat Swarm (v14)",
      actor: {
        id: "act-v14-tiny",
        name: "Rat Swarm (v14)",
        items: [],
        system: {
          attributes: { ac: { normal: { total: 14 }, touch: { total: 14 }, flatFooted: { total: 12 } } },
          traits: {
            size: { base: "tiny", value: 2 },
            creatureSubtypes: { total: new Set(["swarm"]) },
          },
        },
      },
    };
    expect(buildTargetCombatProfileFromToken(preparedTinySwarm)!.defense?.swarmSize).toBe("tiny");

    const preparedNonSwarmFine = {
      id: "tok-v14-fine-nonswarm",
      name: "Sprite (v14)",
      actor: {
        id: "act-v14-fine-nonswarm",
        name: "Sprite (v14)",
        items: [],
        system: {
          attributes: { ac: { normal: { total: 16 }, touch: { total: 16 }, flatFooted: { total: 14 } } },
          traits: { size: { base: "fine", value: 0 }, creatureTypes: { total: new Set(["fey"]) } },
        },
      },
    };
    expect(buildTargetCombatProfileFromToken(preparedNonSwarmFine)!.defense?.swarmSize).toBeUndefined();
  });

  it("parses PF1e system.traits.regen strings and structured flags cleanly while ignoring empty/none/0", () => {
    const trollToken = {
      id: "tok-troll",
      name: "Troll",
      actor: {
        id: "act-troll",
        name: "Troll",
        items: [],
        system: {
          attributes: { ac: { normal: { total: 16 }, touch: { total: 11 }, flatFooted: { total: 14 } } },
          traits: { regen: "5 (acid or fire)" },
        },
      },
    };
    const trollProfile = buildTargetCombatProfileFromToken(trollToken)!;
    expect(trollProfile.defense?.regeneration).toEqual({
      amount: 5,
      suppressedBy: ["acid", "fire"],
    });

    const angelRegen = extractActorDefenses({
      system: { traits: { regen: "10 (good weapons, good spells)" } },
    });
    expect(angelRegen.regeneration).toEqual({ amount: 10, suppressedBy: ["good"] });

    const feyRegen = extractActorDefenses({
      system: { traits: { regen: "5 (cold iron or silver)" } },
    });
    expect(feyRegen.regeneration).toEqual({
      amount: 5,
      suppressedBy: ["alchemicalSilver", "coldIron"],
    });

    // S2-02: slash shorthand, epic/physical tokens, and bare numeric regen
    expect(
      extractActorDefenses({ system: { traits: { regen: "5/acid or fire" } } }).regeneration,
    ).toEqual({ amount: 5, suppressedBy: ["acid", "fire"] });
    expect(
      extractActorDefenses({ system: { traits: { regen: "10 (epic)" } } }).regeneration,
    ).toEqual({ amount: 10, suppressedBy: ["epic"] });
    expect(
      extractActorDefenses({ system: { traits: { regen: "5 (bludgeoning and good)" } } }).regeneration,
    ).toEqual({
      amount: 5,
      suppressedBy: ["bludgeoning", "good"],
      suppressedByGroups: [["bludgeoning", "good"]],
    });
    expect(
      extractActorDefenses({ system: { traits: { regen: "5" } } }).regeneration,
    ).toEqual({ amount: 5, suppressedBy: [] });

    const flaggedRegen = extractActorDefenses({
      flags: { "pf1-next": { regeneration: { amount: 10, suppressedByDamageTypes: ["fire", "acid"] } } },
      system: { traits: { regen: "" } },
    });
    expect(flaggedRegen.regeneration).toEqual({ amount: 10, suppressedBy: ["acid", "fire"] });

    for (const emptyVal of ["", "none", "None", "0", "0 (fire)"]) {
      expect(extractActorDefenses({ system: { traits: { regen: emptyVal } } }).regeneration).toBeUndefined();
    }
  });

  it("flows extracted Swarm & Troll Regeneration end-to-end through resolveAction() and prevents alignment leak in clustered shots", () => {
    // 1. Fine wasp swarm hit by mundane longsword -> 0 damage via resolveAction()
    const waspProfile = buildTargetCombatProfileFromToken({
      id: "tok-wasp-live",
      name: "Wasp Swarm",
      actor: {
        id: "act-wasp-live",
        name: "Wasp Swarm",
        items: [{ name: "Swarm traits", type: "feat", system: { disabled: false } }],
        system: {
          attributes: { ac: { normal: { total: 15 }, touch: { total: 15 }, flatFooted: { total: 14 } } },
          traits: { size: "fine" },
        },
      },
    })!;

    const swordVsSwarm = resolveAction({
      actionName: "Longsword",
      attackKind: "melee",
      baseAttackBonus: 10,
      damageInstances: [{ label: "Longsword", damageType: "slashing", category: "weapon-base", fixedAmount: 12 }],
      target: waspProfile,
      rng: createSequenceRng([15]),
    });
    expect(swordVsSwarm.hitCount).toBe(1);
    expect(swordVsSwarm.totalFinalHpDamage).toBe(0);
    expect(swordVsSwarm.attacks[0]?.damage?.defenseAudit.swarmAdjustedTotal).toBe(-12);

    // 2. AoE Fireball vs Fine wasp swarm -> 1.5x damage via resolveAction()
    const aoeVsSwarm = resolveAction({
      actionName: "Alchemist's Fire Splash",
      attackKind: "ranged-touch",
      isSpellOrSupernatural: true,
      isAreaEffect: true,
      baseAttackBonus: 10,
      damageInstances: [{ label: "Fire", damageType: "fire", category: "energy", fixedAmount: 14 }],
      target: waspProfile,
      rng: createSequenceRng([15]),
    });
    expect(aoeVsSwarm.totalFinalHpDamage).toBe(21);
    expect(aoeVsSwarm.attacks[0]?.damage?.defenseAudit.swarmAdjustedTotal).toBe(7);

    // 3. Troll hit by Flaming weapon vs plain weapon via resolveAction()
    const trollProfile = buildTargetCombatProfileFromToken({
      id: "tok-troll-live",
      name: "Troll",
      actor: {
        id: "act-troll-live",
        name: "Troll",
        items: [],
        system: {
          attributes: { ac: { normal: { total: 16 }, touch: { total: 11 }, flatFooted: { total: 14 } } },
          traits: { regen: "5 (acid or fire)" },
        },
      },
    })!;

    const plainVsTroll = resolveAction({
      actionName: "Greataxe",
      attackKind: "melee",
      baseAttackBonus: 10,
      damageInstances: [{ label: "Greataxe", damageType: "slashing", category: "weapon-base", fixedAmount: 14 }],
      target: trollProfile,
      rng: createSequenceRng([15]),
    });
    expect(plainVsTroll.totalFinalHpDamage).toBe(14);
    expect(plainVsTroll.attacks[0]?.damage?.defenseAudit.regenerationSuppressed).toBe(false);

    const flameVsTroll = resolveAction({
      actionName: "Flaming Greataxe",
      attackKind: "melee",
      baseAttackBonus: 10,
      damageInstances: [
        { label: "Greataxe", damageType: "slashing", category: "weapon-base", fixedAmount: 14 },
        { label: "Flaming", damageType: "fire", category: "energy", fixedAmount: 6 },
      ],
      target: trollProfile,
      rng: createSequenceRng([15]),
    });
    expect(flameVsTroll.totalFinalHpDamage).toBe(20);
    expect(flameVsTroll.attacks[0]?.damage?.defenseAudit.regenerationSuppressed).toBe(true);
    expect(flameVsTroll.attacks[0]?.damage?.defenseAudit.regenerationSuppressedBy).toEqual(["fire"]);

    // 4. resolveClusteredDamagePipeline defaults energyAttack.isWeaponAttack when caller omits isWeaponAttack
    // so per-hit weapon alignment traits cannot leak onto surviving energy riders!
    const omittedWeaponFlagCluster = resolveClusteredDamagePipeline({
      targetDefense: {
        dr: [{ value: 20, bypassLogic: "none", bypassTraits: [] }],
        regeneration: { amount: 5, suppressedBy: ["good", "alchemicalSilver"] },
      },
      hits: [
        {
          hitLabel: "Arrow 1 (Holy Flaming Silver)",
          traits: ["good", "silver"],
          instances: [
            { label: "Arrow", damageType: "piercing", category: "weapon-base", fixedAmount: 8 },
            { label: "Flaming", damageType: "fire", category: "energy", fixedAmount: 6 },
          ],
        },
      ],
    });
    expect(omittedWeaponFlagCluster.finalHpDamage).toBe(6);
    expect(omittedWeaponFlagCluster.resolution.regenerationSuppressed).toBe(false);
    expect(omittedWeaponFlagCluster.defenseAudit.regenerationSuppressedBy).toEqual([]);
  });
});
