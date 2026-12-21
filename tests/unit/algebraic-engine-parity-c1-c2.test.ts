import { describe, expect, it } from "vitest";

import {
  evaluateCriticalRangeStacking,
  evaluateManeuverBonuses,
  evaluateRaySpellAttackInheritance,
  evaluateTeamworkFlanking,
  evaluateUnarmedStrikeEnhancement,
  type CombatManeuverKind,
} from "../../module/combat-next/maneuver-inheritance";
import { resolveBonusLedger } from "../../module/engine/bonus-ledger";
import {
  evaluateAbilityStateExclusivity,
  isSuppressedByAntimagicField,
  normalizeAbilityType,
} from "../../module/rules/ability-type-amf";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";

const ALL_MANEUVERS: readonly CombatManeuverKind[] = [
  "trip",
  "disarm",
  "sunder",
  "grapple",
  "bull-rush",
  "overrun",
  "dirty-trick",
  "drag",
  "reposition",
  "steal",
];

const NON_WEAPON_MANEUVERS: readonly CombatManeuverKind[] = [
  "grapple",
  "bull-rush",
  "overrun",
  "dirty-trick",
  "drag",
  "reposition",
  "steal",
];

const WEAPON_MANEUVERS: readonly CombatManeuverKind[] = ["trip", "disarm", "sunder"];

describe("Wave C1+C2 Algebraic Engine Parity (Track B Lean 4 Specs)", () => {
  describe("AbilityTypes & Antimagic Field suppression (AbilityTypes.lean)", () => {
    it("normalizes Foundry and RAW ability type notations cleanly", () => {
      expect(normalizeAbilityType("Ex")).toBe("ex");
      expect(normalizeAbilityType("(ex)")).toBe("ex");
      expect(normalizeAbilityType("Extraordinary")).toBe("ex");
      expect(normalizeAbilityType("Su")).toBe("su");
      expect(normalizeAbilityType("Supernatural Ability")).toBe("su");
      expect(normalizeAbilityType("Sp")).toBe("sp");
      expect(normalizeAbilityType("spell-like")).toBe("sp");
      expect(normalizeAbilityType("SLA")).toBe("sp");
      expect(normalizeAbilityType("spellArcane")).toBe("spell");
      expect(normalizeAbilityType("divine")).toBe("spell");
      expect(normalizeAbilityType("NA")).toBe("natural");
      expect(normalizeAbilityType("Natural")).toBe("natural");
      expect(normalizeAbilityType("")).toBe("none");
      expect(normalizeAbilityType(undefined)).toBe("none");
      expect(normalizeAbilityType("mundane")).toBe("none");
    });

    it("never suppresses ex/natural/none in AMF, suppresses su/sp/spell unless explicitly exempt", () => {
      // Positive survival cases inside AMF
      expect(isSuppressedByAntimagicField("ex")).toBe(false);
      expect(isSuppressedByAntimagicField("natural")).toBe(false);
      expect(isSuppressedByAntimagicField("none")).toBe(false);
      expect(isSuppressedByAntimagicField("su", { artifactOrDeity: true })).toBe(false);
      expect(isSuppressedByAntimagicField("sp", { instantaneousConjurationCreation: true })).toBe(false);
      expect(isSuppressedByAntimagicField("spell", { amfExempt: true })).toBe(false);

      // Outside AMF nothing is suppressed
      expect(isSuppressedByAntimagicField("su", { inAntimagicField: false })).toBe(false);
      expect(isSuppressedByAntimagicField("sp", { inAntimagicField: false })).toBe(false);
      expect(isSuppressedByAntimagicField("spell", { inAntimagicField: false })).toBe(false);

      // Adversarial negative traps: magical types suppressed inside AMF
      expect(isSuppressedByAntimagicField("su")).toBe(true);
      expect(isSuppressedByAntimagicField("sp")).toBe(true);
      expect(isSuppressedByAntimagicField("spell")).toBe(true);
      expect(isSuppressedByAntimagicField("Su", { inAntimagicField: true })).toBe(true);
    });
  });

  describe("Ability state exclusivity (CombatRules.lean / Track B)", () => {
    it("enforces Rage locks on casting, concentration, and CHA/DEX/INT skills except allowed skills or Moment of Clarity", () => {
      const blockedSpellcraft = evaluateAbilityStateExclusivity({
        rage: true,
        requestedSkill: "Spellcraft",
        requestedSkillAbility: "int",
      });
      expect(blockedSpellcraft.canCastSpells).toBe(false);
      expect(blockedSpellcraft.canMakeConcentrationChecks).toBe(false);
      expect(blockedSpellcraft.blockedSkillAbilities).toEqual(["cha", "dex", "int"]);
      expect(blockedSpellcraft.requestedSkillAllowed).toBe(false);

      const allowedSkills = ["Acrobatics", "Fly", "Intimidate", "Ride"];
      for (const skill of allowedSkills) {
        const res = evaluateAbilityStateExclusivity({
          rage: true,
          requestedSkill: skill,
          requestedSkillAbility: skill === "Intimidate" ? "cha" : "dex",
        });
        expect(res.requestedSkillAllowed).toBe(true);
      }

      const momentOfClarity = evaluateAbilityStateExclusivity({
        rage: true,
        rageAllowsSpellcastingAndSkills: true,
        requestedSkill: "Spellcraft",
        requestedSkillAbility: "int",
      });
      expect(momentOfClarity.canCastSpells).toBe(true);
      expect(momentOfClarity.canMakeConcentrationChecks).toBe(true);
      expect(momentOfClarity.blockedSkillAbilities).toEqual([]);
      expect(momentOfClarity.requestedSkillAllowed).toBe(true);
    });

    it("blocks entering Rage and Charging while fatigued or exhausted", () => {
      const fresh = evaluateAbilityStateExclusivity({ fatigued: false, exhausted: false });
      expect(fresh.canEnterRage).toBe(true);
      expect(fresh.canCharge).toBe(true);

      const fatigued = evaluateAbilityStateExclusivity({ fatigued: true });
      expect(fatigued.canEnterRage).toBe(false);
      expect(fatigued.canCharge).toBe(false);

      const exhausted = evaluateAbilityStateExclusivity({ exhausted: true });
      expect(exhausted.canEnterRage).toBe(false);
      expect(exhausted.canCharge).toBe(false);
    });

    it("disables unarmored AC and Fast Movement when wearing armor, using a shield, or carrying >= medium load", () => {
      const monkFree = evaluateAbilityStateExclusivity({
        wearingArmor: false,
        usingShield: false,
        encumbranceLoad: "light",
      });
      expect(monkFree.unarmoredACActive).toBe(true);
      expect(monkFree.fastMovementActive).toBe(true);

      expect(evaluateAbilityStateExclusivity({ wearingArmor: true }).unarmoredACActive).toBe(false);
      expect(evaluateAbilityStateExclusivity({ usingShield: true }).fastMovementActive).toBe(false);
      expect(evaluateAbilityStateExclusivity({ encumbranceLoad: "medium" }).unarmoredACActive).toBe(false);
      expect(evaluateAbilityStateExclusivity({ encumbranceLoad: "heavy" }).fastMovementActive).toBe(false);
      expect(evaluateAbilityStateExclusivity({ encumbranceLoad: "overloaded" }).unarmoredACActive).toBe(false);
    });

    it("gates Swashbuckler Opportune Parry & Riposte to light/one-handed piercing melee weapons only", () => {
      // Positive cases
      expect(
        evaluateAbilityStateExclusivity({
          parryWeapon: { isMelee: true, isPiercing: true, handedness: "one-handed" },
        }).canOpportuneParryAndRiposte,
      ).toBe(true);
      expect(
        evaluateAbilityStateExclusivity({
          parryWeapon: { isMelee: true, isPiercing: true, handedness: "light" },
        }).canOpportuneParryAndRiposte,
      ).toBe(true);

      // Adversarial negative traps: bow, crossbow, 2H greatsword, slashing longsword, bludgeoning mace
      expect(
        evaluateAbilityStateExclusivity({
          parryWeapon: { isMelee: false, isPiercing: true, handedness: "two-handed" },
        }).canOpportuneParryAndRiposte,
      ).toBe(false); // Longbow
      expect(
        evaluateAbilityStateExclusivity({
          parryWeapon: { isMelee: false, isPiercing: true, handedness: "one-handed" },
        }).canOpportuneParryAndRiposte,
      ).toBe(false); // Hand crossbow
      expect(
        evaluateAbilityStateExclusivity({
          parryWeapon: { isMelee: true, isPiercing: true, handedness: "two-handed" },
        }).canOpportuneParryAndRiposte,
      ).toBe(false); // 2H spear / greatsword
      expect(
        evaluateAbilityStateExclusivity({
          parryWeapon: { isMelee: true, isPiercing: false, handedness: "one-handed" },
        }).canOpportuneParryAndRiposte,
      ).toBe(false); // Longsword / mace
      expect(
        evaluateAbilityStateExclusivity({ parryWeapon: null }).canOpportuneParryAndRiposte,
      ).toBe(false);
    });
  });

  describe("Combat maneuver weapon-bonus inheritance (InheritedRules.lean)", () => {
    it("applies general attack bonuses to all 10 maneuvers", () => {
      for (const maneuver of ALL_MANEUVERS) {
        const res = evaluateManeuverBonuses({
          maneuver,
          bab: 8,
          abilityMod: 4,
          sizeMod: 1,
          generalBonuses: [
            { label: "haste", value: 1 },
            { label: "inspire-courage", value: 2 },
            { label: "flanking", value: 2 },
            { label: "prayer", value: 1 },
          ],
          weaponUsed: false,
          weaponEnhancement: 3,
        });
        expect(res.generalBonusTotal).toBe(6);
        expect(res.weaponBonusApplied).toBe(0);
        expect(res.total).toBe(8 + 4 + 1 + 6);
      }
    });

    it("applies weapon enhancement & weapon feats to trip/disarm/sunder ONLY when weaponUsed with matching property", () => {
      for (const maneuver of WEAPON_MANEUVERS) {
        const applied = evaluateManeuverBonuses({
          maneuver,
          bab: 6,
          abilityMod: 3,
          weaponUsed: true,
          weaponTraits: [maneuver],
          weaponEnhancement: 2,
          weaponFeats: [
            { label: "weapon-focus", value: 1 },
            { label: "weapon-training", value: 1 },
            { label: "weapon-specialization", value: 2 },
          ],
        });
        expect(applied.weaponBonusApplies).toBe(true);
        // Weapon Specialization is damage-only (CRB pp. 137, 198) and must be rejected from CMB.
        expect(applied.weaponBonusApplied).toBe(4);
        expect(applied.rejectedWeaponBonus).toBe(2);
        expect(applied.rejectedWeaponBonuses).toEqual([
          { label: "weapon-specialization", value: 2 },
        ]);
        expect(applied.total).toBe(6 + 3 + 4);

        // Negative trap: not using the weapon
        const unused = evaluateManeuverBonuses({
          maneuver,
          bab: 6,
          abilityMod: 3,
          weaponUsed: false,
          weaponTraits: [maneuver],
          weaponEnhancement: 2,
          weaponFeats: [{ label: "weapon-focus", value: 1 }],
        });
        expect(unused.weaponBonusApplies).toBe(false);
        expect(unused.weaponBonusApplied).toBe(0);
        expect(unused.rejectedWeaponBonus).toBe(3);

        // Negative trap: explicitly missing matching maneuver property
        const wrongProperty = evaluateManeuverBonuses({
          maneuver,
          bab: 6,
          abilityMod: 3,
          weaponUsed: true,
          weaponHasMatchingProperty: false,
          weaponEnhancement: 2,
        });
        expect(wrongProperty.weaponBonusApplies).toBe(false);
        expect(wrongProperty.weaponBonusApplied).toBe(0);
      }
    });

    it("NEVER applies weapon enhancement or weapon feats to non-weapon maneuvers even if weaponUsed is true", () => {
      for (const maneuver of NON_WEAPON_MANEUVERS) {
        const res = evaluateManeuverBonuses({
          maneuver,
          bab: 10,
          abilityMod: 4,
          generalBonus: 2,
          weaponUsed: true,
          weaponTraits: [maneuver],
          weaponEnhancement: 5,
          weaponFeats: [
            { label: "weapon-focus", value: 1 },
            { label: "weapon-training", value: 2 },
          ],
        });
        expect(res.isWeaponManeuver).toBe(false);
        expect(res.weaponBonusApplies).toBe(false);
        expect(res.weaponBonusApplied).toBe(0);
        expect(res.rejectedWeaponBonus).toBe(8);
        expect(res.total).toBe(10 + 4 + 2);
      }
    });
  });

  describe("Ray spell attack inheritance, unarmed dual-typing, crit non-stacking & teamwork flanking", () => {
    it("accepts ray-compatible ranged feats/buffs while rejecting Rapid Shot, Manyshot, Deadly Aim, and Power Attack", () => {
      const ray = evaluateRaySpellAttackInheritance({
        mode: "ray",
        baseAttack: 7,
        numRays: 3,
        modifiers: [
          { kind: "point-blank-shot", attackBonus: 1, damageBonus: 1 },
          { kind: "precise-shot", attackBonus: 0 },
          { kind: "weapon-focus-ray", attackBonus: 1 },
          { kind: "improved-critical-ray", attackBonus: 0 },
          { kind: "inspire-courage", attackBonus: 2, damageBonus: 2 },
          { kind: "bless", attackBonus: 1 },
          { kind: "rapid-shot", attackBonus: -2 },
          { kind: "manyshot", attackBonus: 0 },
          { kind: "deadly-aim", attackBonus: -2, damageBonus: 4 },
          { kind: "power-attack", attackBonus: -2, damageBonus: 6 },
        ],
      });
      expect(ray.isTouchAttack).toBe(true);
      expect(ray.deadlyAimAllowed).toBe(false);
      expect(ray.acceptedModifiers).toEqual([
        "point-blank-shot",
        "precise-shot",
        "weapon-focus-ray",
        "improved-critical-ray",
        "inspire-courage",
        "bless",
      ]);
      expect(ray.rejectedModifiers).toEqual([
        "rapid-shot",
        "manyshot",
        "deadly-aim",
        "power-attack",
      ]);
      expect(ray.totalAttackBonus).toBe(7 + 1 + 1 + 2 + 1);
      expect(ray.totalDamageBonus).toBe(3);
      expect(ray.precisionApplications).toBe(1);

      // Contrast with firearm: touch attack that overrides Deadly Aim exclusion
      const firearm = evaluateRaySpellAttackInheritance({
        mode: "firearm",
        baseAttack: 7,
        modifiers: [{ kind: "deadly-aim", attackBonus: -2, damageBonus: 4 }],
      });
      expect(firearm.isTouchAttack).toBe(true);
      expect(firearm.deadlyAimAllowed).toBe(true);
      expect(firearm.acceptedModifiers).toEqual(["deadly-aim"]);
      expect(firearm.totalDamageBonus).toBe(4);
    });

    it("enforces unarmed strike Magic Weapon / Magic Fang dual-typing and non-stacking", () => {
      const monkBoth = evaluateUnarmedStrikeEnhancement({
        isMonk: true,
        magicWeaponEnhancement: 1,
        magicFangEnhancement: 3,
        attemptedSecondaryNatural: true,
      });
      expect(monkBoth.acceptsMagicWeapon).toBe(true);
      expect(monkBoth.acceptsMagicFang).toBe(true);
      expect(monkBoth.effectiveEnhancement).toBe(3); // highest wins, never 1 + 3 = 4
      expect(monkBoth.shadowedEnhancement).toBe(1);
      expect(monkBoth.stacksAsSecondaryNatural).toBe(false);
      expect(monkBoth.rejectedSources).toContain("secondary-natural-attack");

      const nonMonk = evaluateUnarmedStrikeEnhancement({
        isMonk: false,
        magicWeaponEnhancement: 2,
        magicFangEnhancement: 1,
      });
      expect(nonMonk.acceptsMagicWeapon).toBe(false);
      expect(nonMonk.acceptsMagicFang).toBe(true);
      expect(nonMonk.effectiveEnhancement).toBe(1);
      expect(nonMonk.rejectedSources).toEqual(["magic-weapon"]);
      expect(nonMonk.stacksAsSecondaryNatural).toBe(false);
    });

    it("never stacks Keen, Improved Critical, and Keen Edge threat doubling", () => {
      const scimitar = evaluateCriticalRangeStacking({
        baseThreatMin: 18,
        baseMultiplier: 2,
        hasKeen: true,
        hasImprovedCritical: true,
        hasKeenEdge: true,
        multiplierBonuses: [1, 1],
      });
      expect(scimitar.baseThreatRange).toBe(3);
      expect(scimitar.threatRangeMultiplier).toBe(2);
      expect(scimitar.effectiveThreatRange).toBe(6); // 15-20, NEVER 12 -> 9-20
      expect(scimitar.effectiveThreatMin).toBe(15);
      expect(scimitar.effectiveMultiplier).toBe(3); // max bonus wins, never doubled
      expect(scimitar.shadowedSources).toEqual(["improved-critical", "keen-edge"]);

      const flatAfterDouble = evaluateCriticalRangeStacking({
        baseThreatMin: 19,
        hasKeen: true,
        flatThreatExpand: 1,
      });
      expect(flatAfterDouble.effectiveThreatRange).toBe(5); // (2 * 2) + 1 = 5 (16-20)
      expect(flatAfterDouble.effectiveThreatMin).toBe(16);
    });

    it("enforces Outflank shared requirement and Pack Flanking adjacency with animal companion", () => {
      // Standard flank without shared Outflank -> +2
      expect(
        evaluateTeamworkFlanking({
          standardFlank: true,
          adjacentToAlly: false,
          bothThreaten: true,
          selfHasOutflank: true,
          allyHasOutflank: false,
        }).attackBonus,
      ).toBe(2);

      // Standard flank with shared Outflank -> +4
      expect(
        evaluateTeamworkFlanking({
          standardFlank: true,
          adjacentToAlly: false,
          bothThreaten: true,
          selfHasOutflank: true,
          allyHasOutflank: true,
        }).attackBonus,
      ).toBe(4);

      // Pack Flanking + Outflank adjacent to animal companion when both threaten -> +4
      const packAndOutflank = evaluateTeamworkFlanking({
        standardFlank: false,
        adjacentToAlly: true,
        bothThreaten: true,
        selfHasOutflank: true,
        allyHasOutflank: true,
        selfHasPackFlanking: true,
        allyHasPackFlanking: true,
        isAnimalCompanionOrBonded: true,
      });
      expect(packAndOutflank.isFlanking).toBe(true);
      expect(packAndOutflank.packFlankingActive).toBe(true);
      expect(packAndOutflank.attackBonus).toBe(4);

      // Adversarial traps: not adjacent, not both threatening, or not bonded companion
      expect(
        evaluateTeamworkFlanking({
          standardFlank: false,
          adjacentToAlly: false,
          bothThreaten: true,
          selfHasOutflank: true,
          allyHasOutflank: true,
          selfHasPackFlanking: true,
          allyHasPackFlanking: true,
        }).attackBonus,
      ).toBe(0);
      expect(
        evaluateTeamworkFlanking({
          standardFlank: false,
          adjacentToAlly: true,
          bothThreaten: false,
          selfHasOutflank: true,
          allyHasOutflank: true,
          selfHasPackFlanking: true,
          allyHasPackFlanking: true,
        }).attackBonus,
      ).toBe(0);
      expect(
        evaluateTeamworkFlanking({
          standardFlank: false,
          adjacentToAlly: true,
          bothThreaten: true,
          selfHasOutflank: true,
          allyHasOutflank: true,
          selfHasPackFlanking: true,
          allyHasPackFlanking: true,
          isAnimalCompanionOrBonded: false,
        }).attackBonus,
      ).toBe(0);
    });
  });

  describe("Live ActorPreparationPipeline + BonusLedger integration", () => {
    const pipeline = createActorPreparationPipeline();

    it("suppresses item.system.abilityType su/sp rules (and their GrantItems) in AMF with diagnostics while preserving ex and artifact-exempt rules", () => {
      const baseInput = {
        actorId: "actor-amf-parity",
        rulesetVariant: "paizo_1pp" as const,
        rules: [],
        baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        level: 10,
        bab: 10,
        items: [
          {
            id: "su-aura",
            name: "Divine Aura",
            system: { abilityType: "su" },
            enabled: true,
            rules: [
              { key: "FlatModifier" as const, id: "r-su-ac", selector: "ac", value: 4, bonusType: "sacred" as const },
              { key: "GrantItem" as const, id: "g-su", uuid: "Compendium.pf1.feats.Item.su-bonus-feat" },
            ],
          },
          {
            id: "sp-shield",
            name: "Spectral Ward",
            abilityType: "sp",
            enabled: true,
            rules: [
              { key: "FlatModifier" as const, id: "r-sp-will", selector: "will", value: 3, bonusType: "morale" as const },
            ],
          },
          {
            id: "ex-dodge",
            name: "Defensive Stance Training",
            system: { abilityType: "ex" },
            enabled: true,
            rules: [
              { key: "FlatModifier" as const, id: "r-ex-ac", selector: "ac", value: 2, bonusType: "dodge" as const },
              { key: "GrantItem" as const, id: "g-ex", uuid: "Compendium.pf1.feats.Item.ex-bonus-feat" },
            ],
          },
          {
            id: "artifact-boon",
            name: "Deity Relic",
            system: { abilityType: "su" },
            artifactOrDeity: true,
            enabled: true,
            rules: [
              { key: "FlatModifier" as const, id: "r-artifact-fort", selector: "fort", value: 2, bonusType: "sacred" as const },
            ],
          },
        ],
      };

      const outside = pipeline.prepare({ ...baseInput, inAntimagicField: false });
      expect(outside.stage4.derived.ac.normal).toBe(16); // 10 + 4 (su) + 2 (ex)
      expect(outside.stage4.derived.saves.will).toBe(3);
      expect(outside.stage4.derived.saves.fort).toBe(2);
      expect(outside.stage4.derived.grantedItems).toHaveLength(2);
      expect(outside.stage1.suppressedAntimagicCount).toBe(0);
      expect(outside.stage4.derived.diagnostics.suppressedAntimagic).toHaveLength(0);

      const inside = pipeline.prepare({ ...baseInput, inAntimagicField: true });
      expect(inside.stage4.derived.ac.normal).toBe(12); // 10 + 2 (ex); +4 su suppressed!
      expect(inside.stage4.derived.saves.will).toBe(0); // +3 sp suppressed!
      expect(inside.stage4.derived.saves.fort).toBe(2); // artifactOrDeity survives!
      expect(inside.stage4.derived.grantedItems).toHaveLength(1);
      expect(inside.stage4.derived.grantedItems[0]!.uuid).toBe("Compendium.pf1.feats.Item.ex-bonus-feat");
      expect(inside.stage1.suppressedAntimagicCount).toBe(3); // r-su-ac, g-su, r-sp-will
      expect(inside.stage4.derived.diagnostics.suppressedAntimagic).toHaveLength(3);
      expect(
        inside.stage4.derived.diagnostics.suppressedAntimagic.some((d) => d.ruleId === "r-su-ac" && d.abilityType === "su"),
      ).toBe(true);
      expect(
        inside.stage4.derived.diagnostics.suppressedAntimagic.some((d) => d.ruleId === "r-sp-will" && d.abilityType === "sp"),
      ).toBe(true);
    });

    it("rejects same-stat untyped double-dip on CHA-to-saves and CHA-to-AC via live BonusLedger & pipeline", () => {
      // CHA-to-saves double-dip rejection (e.g. Divine Grace + second untyped CHA-to-saves source)
      const savesLedger = resolveBonusLedger("fort", [
        {
          target: "fort",
          value: 5,
          bonusType: "untyped",
          sourceTag: "class:paladin:divine-grace",
          sourceLabel: "Divine Grace",
          abilitySource: "cha",
          abilityDerivation: "untypedAbilityMod",
        },
        {
          target: "fort",
          value: 5,
          bonusType: "untyped",
          sourceTag: "class:antipaladin:unholy-resilience",
          sourceLabel: "Unholy Resilience",
          abilitySource: "cha",
          abilityDerivation: "untypedAbilityMod",
        },
      ]);
      expect(savesLedger.total).toBe(5);
      expect(savesLedger.shadowedModifiers.length).toBeGreaterThanOrEqual(1);

      // CHA-to-AC double-dip rejection through live ActorPreparationPipeline
      const prepared = pipeline.prepare({
        actorId: "actor-cha-double-dip",
        rulesetVariant: "paizo_1pp",
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 20 }, // +5 CHA
        baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
        rules: [
          {
            key: "StatReplacement",
            target: "ac:dex",
            replacesAbility: "dex",
            withAbility: "cha",
            mode: "replace",
            sourceTag: "mystery:natures-whispers",
            label: "Nature's Whispers",
          },
          {
            key: "FlatModifier",
            selector: "ac",
            value: "@abilities.cha.mod",
            bonusType: "untyped",
            sourceTag: "class:monk:water-dancer-cha-ac",
            label: "Nereid's Grace (Untyped)",
            abilitySource: "cha",
            abilityDerivation: "untypedAbilityMod",
          },
        ],
      });

      // Must be 10 + 5 = 15, NEVER 10 + 5 + 5 = 20!
      expect(prepared.stage4.derived.ac.normal).toBe(15);
    });

    it("shadows duplicate threat-range doublers (Keen + Improved Critical) in live pipeline Stage 3", () => {
      const prepared = pipeline.prepare({
        actorId: "actor-crit-nonstack",
        rulesetVariant: "paizo_1pp",
        baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
        rules: [
          {
            key: "CriticalSpec",
            selector: "weapon-attack",
            threatExpansionSource: "keen",
            threatRangeMultiplier: 2,
            label: "Keen",
          },
          {
            key: "CriticalSpec",
            selector: "weapon-attack",
            threatExpansionSource: "improved-critical",
            threatRangeMultiplier: 2,
            label: "Improved Critical",
          },
        ],
      });
      expect(prepared.stage4.derived.criticalSpec.threatRangeMultiplier).toBe(2);
      expect(prepared.stage4.derived.criticalSpec.shadowedThreatExpansions).toHaveLength(1);
    });
  });

  describe("Regression guards EG-01..EG-06", () => {
    it("EG-01: normalizes spaces/underscores and fails closed on unknown maneuver kinds and unknown traits", () => {
      const bullRushSpace = evaluateManeuverBonuses({
        maneuver: "bull rush" as CombatManeuverKind,
        bab: 10,
        weaponUsed: true,
        weaponEnhancement: 5,
      });
      expect(bullRushSpace.maneuver).toBe("bull-rush");
      expect(bullRushSpace.isWeaponManeuver).toBe(false);
      expect(bullRushSpace.weaponBonusApplies).toBe(false);
      expect(bullRushSpace.weaponBonusApplied).toBe(0);
      expect(bullRushSpace.total).toBe(10);

      const unknown = evaluateManeuverBonuses({
        maneuver: "headbutt" as CombatManeuverKind,
        bab: 10,
        weaponUsed: true,
        weaponTraits: ["bogus-trait" as CombatManeuverKind],
        weaponEnhancement: 5,
      });
      expect(unknown.isWeaponManeuver).toBe(false);
      expect(unknown.weaponBonusApplies).toBe(false);
      expect(unknown.weaponBonusApplied).toBe(0);
      expect(unknown.total).toBe(10);

      // Valid space-separated non-weapon maneuver still receives general bonuses
      const dirtyTrick = evaluateManeuverBonuses({
        maneuver: "dirty trick" as CombatManeuverKind,
        bab: 8,
        generalBonus: 2,
        weaponUsed: true,
        weaponEnhancement: 4,
      });
      expect(dirtyTrick.maneuver).toBe("dirty-trick");
      expect(dirtyTrick.isWeaponManeuver).toBe(false);
      expect(dirtyTrick.weaponBonusApplied).toBe(0);
      expect(dirtyTrick.total).toBe(10);
    });

    it("EG-02: unrelated weaponTraits (e.g. trip on a Guisarme) never strip bonuses from sunder/disarm/trip", () => {
      const guisarmeSunder = evaluateManeuverBonuses({
        maneuver: "sunder",
        bab: 6,
        weaponUsed: true,
        weaponTraits: ["trip"],
        weaponEnhancement: 3,
      });
      expect(guisarmeSunder.weaponBonusApplies).toBe(true);
      expect(guisarmeSunder.weaponBonusApplied).toBe(3);
      expect(guisarmeSunder.total).toBe(9);

      const guisarmeDisarm = evaluateManeuverBonuses({
        maneuver: "disarm",
        bab: 6,
        weaponUsed: true,
        weaponTraits: ["trip"],
        weaponEnhancement: 3,
      });
      expect(guisarmeDisarm.weaponBonusApplies).toBe(true);
      expect(guisarmeDisarm.weaponBonusApplied).toBe(3);
      expect(guisarmeDisarm.total).toBe(9);

      // Explicit opt-out still rejects weapon bonus
      const optedOut = evaluateManeuverBonuses({
        maneuver: "sunder",
        bab: 6,
        weaponUsed: true,
        weaponTraits: ["trip"],
        weaponHasMatchingProperty: false,
        weaponEnhancement: 3,
      });
      expect(optedOut.weaponBonusApplies).toBe(false);
      expect(optedOut.weaponBonusApplied).toBe(0);
    });

    it("EG-03: suppresses ArchetypeReplace patchRules with abilityType su/sp in AMF and preserves envelope order", () => {
      const pipeline = createActorPreparationPipeline();
      const input = {
        actorId: "actor-eg03-amf-order",
        rulesetVariant: "paizo_1pp" as const,
        baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        classes: { fighter: 5 },
        level: 5,
        baseClassFeatures: [{ classTag: "fighter", featureTag: "bravery", minLevel: 2 }],
        items: [
          {
            id: "crit-first-mundane",
            name: "First Keen (Mundane)",
            type: "feat",
            rules: [
              {
                key: "CriticalSpec" as const,
                id: "c-mundane",
                selector: "weapon-attack",
                threatExpansionSource: "improved-critical" as const,
                threatRangeMultiplier: 2 as const,
                label: "Mundane IC",
              },
            ],
          },
          {
            id: "crit-second-ex",
            name: "Second Keen (Ex)",
            system: { abilityType: "ex" },
            rules: [
              {
                key: "CriticalSpec" as const,
                id: "c-ex",
                selector: "weapon-attack",
                threatExpansionSource: "keen" as const,
                threatRangeMultiplier: 2 as const,
                label: "Ex Keen",
              },
            ],
          },
        ],
        rules: [
          {
            key: "ArchetypeReplace" as const,
            sourceTag: "arch-test",
            baseClassTag: "fighter",
            replaces: [],
            adds: [],
            alters: [
              {
                featureTag: "bravery",
                patchRules: [
                  {
                    key: "FlatModifier" as const,
                    id: "pr-su-will",
                    selector: "will",
                    value: 4,
                    bonusType: "sacred" as const,
                    abilityType: "su",
                    label: "Patch Su Will",
                  } as never,
                  {
                    key: "FlatModifier" as const,
                    id: "pr-ex-fort",
                    selector: "fort",
                    value: 2,
                    bonusType: "morale" as const,
                    abilityType: "ex",
                    label: "Patch Ex Fort",
                  } as never,
                ],
              },
            ],
          },
        ],
      };

      const outside = pipeline.prepare({ ...input, inAntimagicField: false });
      expect(outside.stage4.derived.saves.will).toBe(4);
      expect(outside.stage4.derived.saves.fort).toBe(2);
      expect(outside.stage4.derived.criticalSpec.shadowedThreatExpansions).toEqual([
        { source: "Ex Keen", shadowedBy: "Mundane IC" },
      ]);

      const inside = pipeline.prepare({ ...input, inAntimagicField: true });
      // Su patch rule must be suppressed with diagnostic; Ex patch rule stays active
      expect(inside.stage4.derived.saves.will).toBe(0);
      expect(inside.stage4.derived.saves.fort).toBe(2);
      expect(inside.stage1.suppressedAntimagicCount).toBe(1);
      expect(
        inside.stage4.derived.diagnostics.suppressedAntimagic.some(
          (d) => d.ruleId === "pr-su-will" && d.abilityType === "su",
        ),
      ).toBe(true);
      // Relative envelope order must match outside AMF (Mundane IC wins, Ex Keen shadowed)
      expect(inside.stage4.derived.criticalSpec.shadowedThreatExpansions).toEqual([
        { source: "Ex Keen", shadowedBy: "Mundane IC" },
      ]);
    });

    it("EG-04: clamps critical threat minimum to [2, 20] (max range 19) because natural 1 always misses", () => {
      const clamped = evaluateCriticalRangeStacking({
        baseThreatMin: 10,
        hasKeen: true,
      });
      expect(clamped.effectiveThreatMin).toBe(2);
      expect(clamped.effectiveThreatRange).toBe(19);

      const badBase = evaluateCriticalRangeStacking({
        baseThreatMin: 1,
        hasKeen: false,
      });
      expect(badBase.baseThreatMin).toBe(2);
      expect(badBase.effectiveThreatMin).toBe(2);
      expect(badBase.effectiveThreatRange).toBe(19);
    });

    it("EG-05: rejects ray-specific feats on firearm and standard-ranged attack modes", () => {
      const firearm = evaluateRaySpellAttackInheritance({
        mode: "firearm",
        baseAttack: 5,
        modifiers: [
          { kind: "weapon-focus-ray", attackBonus: 1 },
          { kind: "improved-critical-ray", attackBonus: 0 },
          { kind: "point-blank-shot", attackBonus: 1, damageBonus: 1 },
        ],
      });
      expect(firearm.acceptedModifiers).toEqual(["point-blank-shot"]);
      expect(firearm.rejectedModifiers).toEqual(["weapon-focus-ray", "improved-critical-ray"]);
      expect(firearm.totalAttackBonus).toBe(6);

      const bow = evaluateRaySpellAttackInheritance({
        mode: "standard-ranged",
        baseAttack: 5,
        modifiers: [{ kind: "weapon-focus-ray", attackBonus: 1 }],
      });
      expect(bow.acceptedModifiers).toEqual([]);
      expect(bow.rejectedModifiers).toEqual(["weapon-focus-ray"]);
      expect(bow.totalAttackBonus).toBe(5);
    });

    it("EG-06: infers canonical CRB Table 4-2 skill abilities under Rage when requestedSkillAbility is omitted", () => {
      // Blocked CHA/DEX/INT skills without explicit requestedSkillAbility
      for (const blocked of [
        "Spellcraft",
        "Stealth",
        "Diplomacy",
        "Use Magic Device",
        "Disable Device",
        "Knowledge (Arcana)",
        "Perform (Oratory)",
      ]) {
        expect(
          evaluateAbilityStateExclusivity({ rage: true, requestedSkill: blocked }).requestedSkillAllowed,
        ).toBe(false);
      }

      // Allowed Rage skills and STR/WIS/CON skills stay permitted
      for (const allowed of ["Acrobatics", "Fly", "Intimidate", "Ride", "Climb", "Swim", "Perception", "Survival"]) {
        expect(
          evaluateAbilityStateExclusivity({ rage: true, requestedSkill: allowed }).requestedSkillAllowed,
        ).toBe(true);
      }
    });

    it("EG-07: rejects Weapon Specialization and Greater Weapon Specialization from trip/disarm/sunder CMB", () => {
      for (const maneuver of WEAPON_MANEUVERS) {
        const res = evaluateManeuverBonuses({
          maneuver,
          bab: 10,
          abilityMod: 4,
          weaponUsed: true,
          weaponTraits: [maneuver],
          weaponEnhancement: 3,
          weaponFeats: [
            { label: "weapon-focus", value: 1 },
            { label: "weapon-training", value: 2 },
            { label: "Weapon Specialization", value: 2 },
            { label: "greater-weapon-specialization", value: 2 },
            { label: "Weapon Specialization (Longsword)", value: 2 },
            { label: "Weapon Specialization(Longsword)", value: 2 },
            { label: "feat:weapon_specialization", value: 2 },
            { label: "feat:weapon-specialization", value: 2 },
            { label: "feat:greater_weapon_specialization", value: 2 },
          ],
        });
        expect(res.weaponBonusApplies).toBe(true);
        expect(res.weaponEnhancementApplied).toBe(3);
        expect(res.weaponFeatBonusApplied).toBe(3);
        expect(res.weaponBonusApplied).toBe(6);
        expect(res.rejectedWeaponBonus).toBe(14);
        expect(res.rejectedWeaponBonuses).toEqual([
          { label: "Weapon Specialization", value: 2 },
          { label: "greater-weapon-specialization", value: 2 },
          { label: "Weapon Specialization (Longsword)", value: 2 },
          { label: "Weapon Specialization(Longsword)", value: 2 },
          { label: "feat:weapon_specialization", value: 2 },
          { label: "feat:weapon-specialization", value: 2 },
          { label: "feat:greater_weapon_specialization", value: 2 },
        ]);
        expect(res.total).toBe(10 + 4 + 6);
      }
    });

    it("EG-08: inferEnvelopePowerType honors rule.label (Su)/(Ex)/(Sp) over item.name and avoids bare prose false positives", () => {
      const pipeline = createActorPreparationPipeline();
      const input = {
        actorId: "actor-eg08-amf-markers",
        rulesetVariant: "paizo_1pp" as const,
        rules: [],
        baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        classes: { cleric: 5 },
        level: 5,
        items: [
          {
            id: "domain-container",
            name: "Domain Features",
            type: "feat",
            rules: [
              {
                key: "FlatModifier" as const,
                id: "protective-ward-su",
                selector: "ac",
                value: 2,
                bonusType: "deflection" as const,
                label: "Protective Ward (Su)",
              },
              {
                key: "FlatModifier" as const,
                id: "domain-ex-by-tag",
                selector: "fort",
                value: 1,
                bonusType: "competence" as const,
                sourceTag: "su:domain-ward",
                label: "Domain Ward",
              },
            ],
          },
          {
            id: "dwarf-hardy",
            name: "Hardy",
            type: "feat",
            rules: [
              {
                key: "FlatModifier" as const,
                id: "hardy-saves",
                selector: "will",
                value: 2,
                bonusType: "racial" as const,
                label: "Hardy (+2 vs spells and spell-like abilities)",
              },
            ],
          },
          {
            id: "spell-mundane",
            name: "Fascinated by the Mundane",
            type: "spell",
            rules: [
              {
                key: "FlatModifier" as const,
                id: "mundane-spell-penalty",
                selector: "ref",
                value: -2,
                bonusType: "penalty" as const,
                label: "Fascinated by the Mundane",
              },
            ],
          },
          {
            id: "spell-extraordinary",
            name: "Extraordinary Concentration",
            type: "spell",
            rules: [
              {
                key: "FlatModifier" as const,
                id: "extraordinary-spell-buff",
                selector: "skill:concentration",
                value: 4,
                bonusType: "competence" as const,
                label: "Extraordinary Concentration",
              },
            ],
          },
          {
            id: "item-su-override",
            name: "Domain Aura (Su)",
            type: "feat",
            rules: [
              {
                key: "FlatModifier" as const,
                id: "rule-ex-overrides-item-su-name",
                selector: "cmd",
                value: 2,
                bonusType: "untyped" as const,
                label: "Physical Training (Ex)",
              },
            ],
          },
        ],
      };

      const outside = pipeline.prepare({ ...input, inAntimagicField: false });
      expect(outside.stage4.derived.ac.normal).toBe(12);
      expect(outside.stage4.derived.saves.fort).toBe(1);
      expect(outside.stage4.derived.saves.will).toBe(2);
      expect(outside.stage4.derived.saves.ref).toBe(-2);
      expect(outside.stage3.totals.get("skill:concentration")).toBe(4);
      // 10 + 2 (Protective Ward deflection applies to CMD) + 2 (Physical Training cmd)
      expect(outside.stage4.derived.cmd.total).toBe(14);

      const inside = pipeline.prepare({ ...input, inAntimagicField: true });
      // Rule-level (Su) and su: prefix suppressed despite plain item.name "Domain Features"
      expect(inside.stage4.derived.ac.normal).toBe(10);
      expect(inside.stage4.derived.saves.fort).toBe(0);
      // Dwarf Hardy prose "spell-like abilities" NOT falsely suppressed
      expect(inside.stage4.derived.saves.will).toBe(2);
      // Spells containing prose "Mundane" / "Extraordinary" ARE suppressed
      expect(inside.stage4.derived.saves.ref).toBe(0);
      expect(inside.stage3.totals.get("skill:concentration") ?? 0).toBe(0);
      // Rule-level (Ex) overrides item.name "(Su)"
      expect(inside.stage4.derived.cmd.total).toBe(12);
      const suppressedIds = inside.stage4.derived.diagnostics.suppressedAntimagic.map((d) => d.ruleId);
      expect(suppressedIds).toContain("protective-ward-su");
      expect(suppressedIds).toContain("domain-ex-by-tag");
      expect(suppressedIds).toContain("mundane-spell-penalty");
      expect(suppressedIds).toContain("extraordinary-spell-buff");
      expect(suppressedIds).not.toContain("hardy-saves");
      expect(suppressedIds).not.toContain("rule-ex-overrides-item-su-name");
    });

    it("EG-09: never AMF-suppresses ArchetypeReplace itself or self-suppressing Aura(suppressesMagic: true)", () => {
      const pipeline = createActorPreparationPipeline();
      const input = {
        actorId: "actor-eg09-amf-structural",
        rulesetVariant: "paizo_1pp" as const,
        rules: [],
        baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        classes: { fighter: 5 },
        level: 5,
        baseClassFeatures: [{ classTag: "fighter", featureTag: "bravery", minLevel: 2 }],
        items: [
          {
            id: "su-archetype-item",
            name: "Mystic Archetype (Su)",
            type: "feat",
            system: { abilityType: "su" },
            rules: [
              {
                key: "ArchetypeReplace" as const,
                id: "arch-su-replace",
                sourceTag: "arch:mystic",
                baseClassTag: "fighter",
                replaces: [{ featureTag: "bravery" }],
                adds: [],
                alters: [],
              },
            ],
          },
          {
            id: "amf-spell-item",
            name: "Antimagic Field",
            type: "spell",
            rules: [
              {
                key: "Aura" as const,
                id: "amf-self-aura",
                slug: "antimagic-field",
                label: "Antimagic Field",
                radiusFt: 10,
                shape: "emanation" as const,
                affects: "all" as const,
                suppressesMagic: true,
                requiresLineOfEffect: true,
                effects: [],
              },
              {
                key: "Aura" as const,
                id: "non-amf-spell-aura",
                slug: "magic-circle",
                label: "Magic Circle Against Evil",
                radiusFt: 10,
                shape: "emanation" as const,
                affects: "allies" as const,
                suppressesMagic: false,
                requiresLineOfEffect: true,
                effects: [],
              },
            ],
          },
        ],
      };

      const inside = pipeline.prepare({ ...input, inAntimagicField: true });
      // ArchetypeReplace permanently replaced bravery even inside AMF
      expect(inside.stage1.activeOptions.has("self:feature:bravery")).toBe(false);
      // Antimagic Field aura survives its own AMF gate; ordinary spell aura is suppressed
      expect(inside.stage4.derived.auras.map((a) => a.slug)).toEqual(["antimagic-field"]);
      expect(
        inside.stage4.derived.diagnostics.suppressedAntimagic.some((d) => d.ruleId === "arch-su-replace"),
      ).toBe(false);
      expect(
        inside.stage4.derived.diagnostics.suppressedAntimagic.some((d) => d.ruleId === "amf-self-aura"),
      ).toBe(false);
      expect(
        inside.stage4.derived.diagnostics.suppressedAntimagic.some((d) => d.ruleId === "non-amf-spell-aura"),
      ).toBe(true);
    });

    it("AMF-01: explicit rule.powerType overrides item.abilityType in the AMF gate (Su/Ex/magic-item/mundane)", () => {
      const pipeline = createActorPreparationPipeline();
      const input = {
        actorId: "actor-amf01-powertype-override",
        rulesetVariant: "paizo_1pp" as const,
        rules: [],
        baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
        baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        classes: { cleric: 5 },
        level: 5,
        items: [
          {
            id: "ex-item-with-su-and-magic-rules",
            name: "Mixed Ex Item",
            type: "feat",
            abilityType: "ex" as const,
            rules: [
              {
                key: "FlatModifier" as const,
                id: "rule-powertype-su-on-ex-item",
                selector: "will",
                value: 3,
                bonusType: "sacred" as const,
                powerType: "Su",
                label: "Su Rule On Ex Item",
              } as never,
              {
                key: "FlatModifier" as const,
                id: "rule-powertype-magic-on-ex-item",
                selector: "ref",
                value: 2,
                bonusType: "resistance" as const,
                powerType: "magic-item",
                label: "Magic Item Rule On Ex Item",
              } as never,
            ],
          },
          {
            id: "su-item-with-ex-and-mundane-rules",
            name: "Mixed Su Item",
            type: "feat",
            abilityType: "su" as const,
            rules: [
              {
                key: "FlatModifier" as const,
                id: "rule-powertype-ex-on-su-item",
                selector: "fort",
                value: 2,
                bonusType: "competence" as const,
                powerType: "Ex",
                label: "Ex Rule On Su Item",
              } as never,
              {
                key: "FlatModifier" as const,
                id: "rule-powertype-mundane-on-su-item",
                selector: "ac",
                value: 1,
                bonusType: "natural" as const,
                powerType: "mundane",
                label: "Mundane Rule On Su Item",
              } as never,
            ],
          },
        ],
      };

      const outside = pipeline.prepare({ ...input, inAntimagicField: false });
      expect(outside.stage4.derived.saves.will).toBe(3);
      expect(outside.stage4.derived.saves.ref).toBe(2);
      expect(outside.stage4.derived.saves.fort).toBe(2);
      expect(outside.stage4.derived.ac.normal).toBe(11);

      const inside = pipeline.prepare({ ...input, inAntimagicField: true });
      // Su and magic-item rules on an Ex item are suppressed inside AMF
      expect(inside.stage4.derived.saves.will).toBe(0);
      expect(inside.stage4.derived.saves.ref).toBe(0);
      // Ex and mundane rules on a Su item survive inside AMF
      expect(inside.stage4.derived.saves.fort).toBe(2);
      expect(inside.stage4.derived.ac.normal).toBe(11);
      const suppressedIds = inside.stage4.derived.diagnostics.suppressedAntimagic.map((d) => d.ruleId);
      expect(suppressedIds).toContain("rule-powertype-su-on-ex-item");
      expect(suppressedIds).toContain("rule-powertype-magic-on-ex-item");
      expect(suppressedIds).not.toContain("rule-powertype-ex-on-su-item");
      expect(suppressedIds).not.toContain("rule-powertype-mundane-on-su-item");
    });
  });
});
