import { describe, expect, it } from "vitest";
import { buildUnifiedStrikes } from "../../module/combat-next/strike-factory";
import { resolveAction, createSequenceRng } from "../../module/combat-next/action-resolver";
import { evaluateEitrActorCapabilities } from "../../module/rules/eitr-ruleset";
import { expectDefectWitness } from "./_defect-witness";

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
      const hasIsTouchField = "isTouch" in pistol!;
      expectDefectWitness(hasIsTouchField, true, false, "L3.1-A-vm");

      // Action resolver currently blocks Deadly Aim on ALL touch attacks (including firearm touch)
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
      // BAB +6 => Deadly Aim gives -2 atk / +4 dmg on firearm touch (raw damage 4 + 4 = 8; currently blocked -> 4)
      expectDefectWitness(resolvedFirearm.attacks[0]!.finalHpDamage, 8, 4, "L3.1-A-resolver");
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
      // Two wings + 1 Haste extra wing = 3 chips under published CRB Haste; currently suppressed -> 2 chips
      expectDefectWitness(wing.attacks.length, 3, 2, "L3.2-A");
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

  describe("L3.3 — EitR GTWF Reconciliation (ElephantInTheRoom.lean:241)", () => {
    it("[L3.3-A] EitR requires BOTH TWF and GTWF for 2+ off-hand attacks (TWF alone grants 1 off-hand attack)", () => {
      const caps = evaluateEitrActorCapabilities(
        {
          bab: 11,
          ownedFeats: ["two-weapon-fighting"],
        },
        "eitr_2021",
      );
      // Lean ElephantInTheRoom.lean:241 requires hasTwf && hasGtwf for 2/3 off-hand attacks;
      // TWF alone yields 1 off-hand attack (currently eitr-ruleset grants 3 without GTWF)
      expectDefectWitness(caps.twfOffhandAttacks, 1, 3, "L3.3-A");
    });
  });
});
