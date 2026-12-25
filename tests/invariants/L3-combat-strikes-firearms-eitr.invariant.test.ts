import { describe, expect, it } from "vitest";
import { buildUnifiedStrikes } from "../../module/combat-next/strike-factory";
import { resolveAction, createSequenceRng } from "../../module/combat-next/action-resolver";
import { evaluateEitrActorCapabilities } from "../../module/rules/eitr-ruleset";
import { composeAdditiveDamageMultiplier } from "../../module/rules/elements/critical-spec";
import { evaluateRageEntryLegality } from "../../module/ux-next/sheets/roll-options-dock";
import { resolveFirearmRangeDecision } from "../../module/applications/actor/alt-tactical-bridge.mjs";

/**
 * Domain L3 — Strikes, Firearms vs Rays, Natural Attack Routines, Haste, EitR GTWF & Rage.
 * Grounded in formal/PF1e/CombatRules.lean, Tier4Systems.lean, InheritedRules.lean,
 * ElephantInTheRoom.lean and Master Spec v2.5 (§3 L3.1–L3.5).
 */
describe("L3 — Combat Strikes, Firearms, Natural Routines & EitR Invariants", () => {
  describe("L3.1 — Firearm Touch AC & Deadly Aim Exemption (Tier4Systems.lean:221, InheritedRules.lean:238)", () => {
    it("[L3.1-A] UnifiedStrikeViewModel preserves isTouch/isFirearm and Deadly Aim applies to firearm touch", () => {
      const strikes = buildUnifiedStrikes(
        {
          bab: 6,
          abilityMods: { str: 0, dex: 4, con: 1, int: 0, wis: 1, cha: 0 },
        },
        [
          {
            id: "wpn-pistol",
            name: "Early Pistol",
            type: "weapon",
            equipped: true,
            proficient: true,
            weaponSubtype: "ranged",
            isFirearm: true,
            rangeIncrementFt: 20,
            properties: ["fir"],
            damageDice: "1d8",
            damageTypes: ["piercing"],
          },
        ],
        ["self:feat:deadly-aim", "self:mode:deadly-aim", "attack:firearm-touch"],
      );
      const pistol = strikes.find((s) => s.label === "Early Pistol");
      expect(pistol).toBeDefined();
      expect(pistol!.isTouch).toBe(true);
      expect(pistol!.isFirearm).toBe(true);
      expect(pistol!.firearmEra).toBe("early");
      expect(pistol!.isRayOrSpellTouch).toBe(false);

      // Action resolver allows Deadly Aim on firearm touch attacks (`attack:firearm-touch`)
      const resolvedFirearm = resolveAction({
        actionName: "Early Pistol",
        attackKind: "ranged-touch",
        defenseKind: "touch",
        rollOptions: ["attack:firearm-touch"],
        bab: 6,
        baseAttackBonus: 10,
        damageInstances: [{ formula: "1d8", damageType: "piercing", category: "weapon-base", multiplyOnCrit: true }],
        toggles: { deadlyAim: true },
        target: { tokenId: "tok-bandit", name: "Bandit", ac: 18, touchAc: 12, flatFootedAc: 16 },
        rng: createSequenceRng([15, 4]),
      });
      // BAB +6 => Deadly Aim gives -2 atk / +4 dmg on firearm touch (raw damage 4 + 4 = 8)
      expect(resolvedFirearm.attacks[0]!.finalHpDamage).toBe(8);
    });

    it("[L3.1-B] enforces Early (1 inc touch / 5x max) and Advanced (5 inc touch / 10x max) firearm range law", () => {
      expect(resolveFirearmRangeDecision({ isFirearm: true, firearmEra: "early", distanceFt: 20, rangeIncrementFt: 20 })).toEqual({
        isFirearmTouch: true,
        maxIncrements: 5,
      });
      expect(resolveFirearmRangeDecision({ isFirearm: true, firearmEra: "early", distanceFt: 30, rangeIncrementFt: 20 })).toEqual({
        isFirearmTouch: false,
        maxIncrements: 5,
      });
      expect(resolveFirearmRangeDecision({ isFirearm: true, firearmEra: "advanced", distanceFt: 100, rangeIncrementFt: 20 })).toEqual({
        isFirearmTouch: true,
        maxIncrements: 10,
      });
      expect(resolveFirearmRangeDecision({ isFirearm: true, firearmEra: "advanced", distanceFt: 120, rangeIncrementFt: 20 })).toEqual({
        isFirearmTouch: false,
        maxIncrements: 10,
      });
    });

    it("Deadly Aim remains blocked on spell rays", () => {
      const resolvedRay = resolveAction({
        actionName: "Scorching Ray",
        attackKind: "ranged-touch",
        defenseKind: "touch",
        rollOptions: ["attack:touch", "attack:ray"],
        bab: 6,
        baseAttackBonus: 10,
        damageInstances: [{ formula: "4d6", damageType: "fire", category: "energy", multiplyOnCrit: true }],
        toggles: { deadlyAim: true },
        target: { tokenId: "tok-bandit", name: "Bandit", ac: 18, touchAc: 12, flatFootedAc: 16 },
        rng: createSequenceRng([15, 3, 3, 3, 3]),
      });
      expect(resolvedRay.attacks[0]!.finalHpDamage).toBe(12);
    });
  });

  describe("L3.2 — Natural Attack Routines & Published RAW Haste (CombatRules.lean:33-74, [PF1-RAW])", () => {
    it("[L3.2-A] Haste permits 1 extra attack on a secondary natural attack keeping Multiattack -2 and +1 Haste", () => {
      const strikes = buildUnifiedStrikes(
        {
          bab: 8,
          abilityMods: { str: 6, dex: 0, con: 3, int: 0, wis: 0, cha: 0 },
        },
        [
          {
            id: "nat-wing",
            name: "Wing",
            type: "attack",
            subType: "natural",
            equipped: true,
            proficient: true,
            naturalPrimary: false,
            naturalCount: 2,
            damageDice: "1d6",
            damageTypes: ["bludgeoning"],
          },
          {
            id: "nat-bite",
            name: "Bite",
            type: "attack",
            subType: "natural",
            equipped: true,
            proficient: true,
            naturalPrimary: true,
            naturalCount: 1,
            damageDice: "1d8",
            damageTypes: ["piercing"],
          },
        ],
        ["self:buff:haste", "self:feat:multiattack"],
      );
      const wing = strikes.find((s) => s.label === "Wing")!;
      const bite = strikes.find((s) => s.label === "Bite")!;
      // CombatRules.lean:77: Haste grants 1 extra attack on primary natural attacks (Bite -> 2),
      // NEVER on secondary natural attacks (Wing stays 2, keeping Multiattack -2 and +1 Haste).
      expect(bite.attacks.length).toBe(2);
      expect(wing.attacks.length).toBe(2);
      expect(wing.attacks[0]!.bonus).toBe(13);
      expect(wing.breakdown.damageTotal).toBe(3);
    });

    it("[L3.2-B] enforces sole-natural 1.5x Str, single-type multi-natural +0/1.0x Str, occupied limb rejection, and Speed+Haste non-stacking", () => {
      // Single natural attack type with 2 attacks ("2 Wings"): promoted to primary (+0, 1.0x Str — NOT 1.5x Str!)
      const twoWings = buildUnifiedStrikes(
        { bab: 6, abilityMods: { str: 4, dex: 0, con: 2, int: 0, wis: 0, cha: 0 } },
        [
          {
            id: "nat-wings",
            name: "2 Wings",
            type: "attack",
            subType: "natural",
            equipped: true,
            proficient: true,
            naturalPrimary: false,
            naturalCount: 2,
            damageDice: "1d6",
            damageTypes: ["bludgeoning"],
          },
        ],
      );
      expect(twoWings[0]!.attacks.length).toBe(2);
      expect(twoWings[0]!.attacks[0]!.bonus).toBe(10); // BAB 6 + Str 4 + 0 (primary!)
      expect(twoWings[0]!.breakdown.damageTotal).toBe(4); // 1.0x Str (NOT 1.5x!)

      // Sole natural attack ("1 Wing"): promoted to primary (+0, 1.5x Str = +6!)
      const soleWing = buildUnifiedStrikes(
        { bab: 6, abilityMods: { str: 4, dex: 0, con: 2, int: 0, wis: 0, cha: 0 } },
        [
          {
            id: "nat-wing-sole",
            name: "Wing",
            type: "attack",
            subType: "natural",
            equipped: true,
            proficient: true,
            naturalPrimary: false,
            naturalCount: 1,
            damageDice: "1d6",
            damageTypes: ["bludgeoning"],
          },
        ],
      );
      expect(soleWing[0]!.attacks[0]!.bonus).toBe(10);
      expect(soleWing[0]!.breakdown.damageTotal).toBe(6); // 1.5x Str!

      // Occupied limb rejection (CombatRules.lean:53-60): Claw on right-hand blocked when sword occupies right-hand
      const occupiedLimb = buildUnifiedStrikes(
        { bab: 6, abilityMods: { str: 4, dex: 0, con: 2, int: 0, wis: 0, cha: 0 } },
        [
          {
            id: "wpn-sword",
            name: "Longsword",
            type: "weapon",
            equipped: true,
            proficient: true,
            weaponSubtype: "1h",
            limbId: "right-hand",
            damageDice: "1d8",
            damageTypes: ["slashing"],
          },
          {
            id: "nat-claw-r",
            name: "Right Claw",
            type: "attack",
            subType: "natural",
            equipped: true,
            proficient: true,
            naturalPrimary: true,
            limbId: "right-hand",
            damageDice: "1d4",
            damageTypes: ["slashing"],
          },
        ],
        ["attack:mixed-natural-routine"],
      );
      expect(occupiedLimb.some((s) => s.label === "Right Claw")).toBe(false);

      // Speed + Haste never stack (at most 1 extra top-BAB attack)
      const speedHaste = buildUnifiedStrikes(
        { bab: 6, abilityMods: { str: 4, dex: 0, con: 2, int: 0, wis: 0, cha: 0 } },
        [
          {
            id: "wpn-speed",
            name: "Speed Longsword",
            type: "weapon",
            equipped: true,
            proficient: true,
            weaponSubtype: "1h",
            properties: ["spd"],
            damageDice: "1d8",
            damageTypes: ["slashing"],
          },
        ],
        ["self:buff:haste"],
      );
      // BAB 6 => 2 base iteratives + 1 extra (Speed/Haste non-stacking) = 3, NOT 4!
      expect(speedHaste[0]!.attacks.length).toBe(3);
    });

    it("Manyshot applies crit multiplier and precision damage to Arrow 1 only (holding boundary)", () => {
      const res = resolveAction({
        actionName: "Longbow",
        attackKind: "ranged",
        fullAttack: true,
        bab: 6,
        baseAttackBonus: 12,
        critThreatMin: 20,
        critMultiplier: 3,
        damageInstances: [
          { formula: "1d8", damageType: "piercing", category: "weapon-base", multiplyOnCrit: true },
          { formula: "2d6", damageType: "precision", category: "precision", multiplyOnCrit: false },
        ],
        toggles: { manyshot: true },
        target: { tokenId: "tok-ogre", name: "Ogre", ac: 15, touchAc: 10, flatFootedAc: 15 },
        // Attack 1: nat 20 (threat), confirm 15 (hit); Arrow 1 crit 3x(5) + 2d6(4+4) = 23; Arrow 2 non-crit 5 (no precision)
        rng: createSequenceRng([20, 15, 5, 5, 5, 4, 4, 5, 2]),
      });
      expect(res.attacks[0]!.hitStatus).toBe("critical-hit");
      expect(res.attacks[0]!.finalHpDamage).toBe(28);
    });
  });

  describe("L3.3–L3.5 — EitR GTWF, Rage Immunities & Additive Multipliers (ElephantInTheRoom.lean:241, Tier4Systems.lean:273)", () => {
    it("[L3.3-A] EitR requires BOTH TWF and GTWF for 2+ off-hand attacks (TWF alone grants 1 off-hand attack)", () => {
      const twfOnly = evaluateEitrActorCapabilities(
        {
          bab: 11,
          ownedFeats: ["two-weapon-fighting"],
        },
        "eitr_2021",
      );
      expect(twfOnly.twfOffhandAttacks).toBe(1);

      const twfPlusGtwf = evaluateEitrActorCapabilities(
        {
          bab: 11,
          ownedFeats: ["two-weapon-fighting", "greater-two-weapon-fighting"],
        },
        "eitr_2021",
      );
      expect(twfPlusGtwf.twfOffhandAttacks).toBe(3);
    });

    it("[L3.4-A] separates fatigueImmune vs exhaustionImmune for Rage entry (Lame Oracle L5 allows fatigued but blocks exhausted)", () => {
      expect(
        evaluateRageEntryLegality({
          targetActive: true,
          fatigued: true,
          exhausted: false,
          fatigueImmune: true,
          exhaustionImmune: false,
        }).legal,
      ).toBe(true);

      expect(
        evaluateRageEntryLegality({
          targetActive: true,
          fatigued: false,
          exhausted: true,
          fatigueImmune: true,
          exhaustionImmune: false,
        }).legal,
      ).toBe(false);

      expect(
        evaluateRageEntryLegality({
          targetActive: true,
          fatigued: false,
          exhausted: true,
          fatigueImmune: false,
          exhaustionImmune: true,
        }).legal,
      ).toBe(true);

      // Exiting Rage is always permitted even while exhausted
      expect(
        evaluateRageEntryLegality({
          targetActive: false,
          fatigued: false,
          exhausted: true,
          fatigueImmune: false,
          exhaustionImmune: false,
        }).legal,
      ).toBe(true);
    });

    it("[L3.5-A] composes PF1e additive damage multipliers (Spirited Charge x2 + Lance crit x3 => x4, x2 + x2 => x3)", () => {
      expect(composeAdditiveDamageMultiplier(2, 2)).toBe(3);
      expect(composeAdditiveDamageMultiplier(3, 2)).toBe(4);
    });
  });
});
