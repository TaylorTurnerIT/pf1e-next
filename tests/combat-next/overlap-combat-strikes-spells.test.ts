import { describe, expect, it } from "vitest";
import {
  buildCombinedFullAttackRoutine,
  buildUnifiedStrikes,
  type StrikeActorState,
  type StrikeItemInput,
} from "../../module/combat-next/strike-factory";
import {
  resolveClusteredDamagePipeline,
  resolveDamagePipeline,
} from "../../module/combat-next/damage-pipeline";
import {
  createSequenceRng as createActionRng,
  resolveAction,
} from "../../module/combat-next/action-resolver";
import {
  createSequenceRng as createSpellRng,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";
import {
  PolymorphManager,
  applyPolymorphForm,
  applySizeSpell,
  createPolymorphState,
  evaluatePolymorphSpellcastingRestrictions,
  setAntimagicField,
  type PolymorphActorBaseline,
} from "../../module/combat-next/polymorph-manager";
import type { PolymorphFormRule } from "../../module/engine/types";

describe("Overlap Fixes: Combat Strikes, Damage Pipeline, Action Resolver, Spell Resolver & Polymorph", () => {
  /* ======================================================================== */
  /*  1. strike-factory.ts                                                    */
  /* ======================================================================== */
  describe("1. strike-factory.ts", () => {
    it("normalizes camelCase Unchained class tags (monkUnchained) for Flurry and L3 Ki Strike magic (PU p. 16)", () => {
      const ucMonk3: StrikeActorState = {
        bab: 3,
        level: 3,
        abilityMods: { str: 3, dex: 2, con: 2, int: 0, wis: 3, cha: 0 },
        classes: { monkUnchained: 3 },
        kiPoolRemaining: 2,
      };
      const strikes = buildUnifiedStrikes(ucMonk3, [], {
        flurryOfBlows: true,
        includeUnarmed: true,
        includeManeuvers: false,
      });
      const unarmed = strikes.find((s) => s.category === "unarmed")!;
      expect(unarmed).toBeDefined();
      // Unchained Monk L3 Flurry: 1 primary + 1 Flurry extra at full BAB (+3 +3 = +6)
      expect(unarmed.attacks.map((a) => a.bonus)).toEqual([6, 6]);
      // PU p. 16: Unchained Monk Ki Strike grants DR/magic at L3 (NOT L4)
      expect(unarmed.drBypassTraits).toContain("magic");

      // Chained Monk L3 does NOT yet get Ki Strike magic (CRB p. 59 unlocks at L4)
      const chainedMonk3: StrikeActorState = {
        ...ucMonk3,
        classes: { monk: 3 },
      };
      const chainedStrikes = buildUnifiedStrikes(chainedMonk3, [], {
        includeUnarmed: true,
        includeManeuvers: false,
      });
      const chainedUnarmed = chainedStrikes.find((s) => s.category === "unarmed")!;
      expect(chainedUnarmed.drBypassTraits).not.toContain("magic");

      // Unchained Monk L11 camelCase gets 2 Flurry extra attacks
      const ucMonk11: StrikeActorState = {
        ...ucMonk3,
        bab: 11,
        level: 11,
        classes: { monkUnchained: 11 },
      };
      const strikes11 = buildUnifiedStrikes(ucMonk11, [], {
        flurryOfBlows: true,
        includeUnarmed: true,
        includeManeuvers: false,
      });
      const unarmed11 = strikes11.find((s) => s.category === "unarmed")!;
      const flurryChips = unarmed11.attacks.filter((a) => a.tag === "Flurry");
      expect(flurryChips).toHaveLength(2);
    });

    it("unlocks Brawler Flurry strictly at L2 (never L1), accepts self:ability:brawler-s-flurry, and picks best Flurry in Monk 1 / Brawler 15", () => {
      const cestus: StrikeItemInput = {
        id: "cestus",
        name: "Cestus",
        type: "weapon",
        equipped: true,
        weaponSubtype: "light",
        damageDice: "1d4",
        damageTypes: ["bludgeoning", "piercing"],
        weaponGroups: ["close"],
      };

      // Brawler L1 must NOT get Flurry (ACG p. 24 unlocks at L2)
      const brawler1: StrikeActorState = {
        bab: 1,
        level: 1,
        abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 },
        classes: { brawler: 1 },
      };
      const b1Strikes = buildUnifiedStrikes(brawler1, [cestus], {
        options: ["self:ability:brawler-s-flurry"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(b1Strikes[0]!.attacks.filter((a) => a.tag === "Flurry")).toHaveLength(0);
      expect(b1Strikes[0]!.attacks).toHaveLength(1);

      // Brawler L2 unlocks Flurry via `self:ability:brawler-s-flurry`
      const brawler2: StrikeActorState = { ...brawler1, bab: 2, level: 2, classes: { brawler: 2 } };
      const b2Strikes = buildUnifiedStrikes(brawler2, [cestus], {
        options: ["self:ability:brawler-s-flurry"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(b2Strikes[0]!.attacks.filter((a) => a.tag === "Flurry")).toHaveLength(1);

      // Monk 1 / Brawler 15 in light armor AND unarmored must choose Brawler 15 (3 extra attacks), never shadowed by Monk 1!
      const monk1Brawler15Armored: StrikeActorState = {
        bab: 15,
        level: 16,
        abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 2, cha: 0 },
        classes: { monk: 1, brawler: 15 },
        wearingArmorOrShield: true,
        wearingMediumOrHeavyArmorOrShield: false,
      };
      const mbArmored = buildUnifiedStrikes(monk1Brawler15Armored, [cestus], {
        options: ["self:mode:flurry-of-blows"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(mbArmored[0]!.attacks.filter((a) => a.tag === "Flurry")).toHaveLength(3);

      const monk1Brawler15Unarmored: StrikeActorState = {
        ...monk1Brawler15Armored,
        wearingArmorOrShield: false,
      };
      const mbUnarmored = buildUnifiedStrikes(monk1Brawler15Unarmored, [cestus], {
        options: ["self:mode:flurry-of-blows"],
        includeUnarmed: true,
        includeManeuvers: false,
      });
      const mbUnarmed = mbUnarmored.find((s) => s.category === "unarmed")!;
      expect(mbUnarmed.attacks.filter((a) => a.tag === "Flurry")).toHaveLength(3);

      // Fighter 10 / Unchained Monk 1 scales Flurry extra attacks on Unchained Monk L1 (+1), NOT actor:level 11 (+2)!
      const fighter10UcMonk1: StrikeActorState = {
        bab: 11,
        level: 11,
        abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 2, cha: 0 },
        classes: { fighter: 10, monkUnchained: 1 },
      };
      const f10m1 = buildUnifiedStrikes(fighter10UcMonk1, [], {
        flurryOfBlows: true,
        includeUnarmed: true,
        includeManeuvers: false,
      });
      expect(f10m1[0]!.attacks.filter((a) => a.tag === "Flurry")).toHaveLength(1);

      // Sacred Fist Warpriest L8 gets Chained Monk Flurry progression (+2 extra attacks at L8)
      const sacredFist8: StrikeActorState = {
        bab: 6,
        level: 8,
        abilityMods: { str: 3, dex: 2, con: 2, int: 0, wis: 3, cha: 0 },
        classes: { warpriest: 8 },
        activeOptions: ["self:archetype:sacred-fist"],
      };
      const sf8 = buildUnifiedStrikes(sacredFist8, [], {
        flurryOfBlows: true,
        includeUnarmed: true,
        includeManeuvers: false,
      });
      expect(sf8[0]!.attacks.filter((a) => a.tag === "Flurry")).toHaveLength(2);
    });

    it("supports Feral Combat Training in Flurry, forbids TWF off-hand & mixed naturals during Flurry, and blocks Haste on secondary naturals", () => {
      const claw: StrikeItemInput = {
        id: "claw-1",
        name: "Claw",
        type: "attack",
        subType: "natural",
        damageDice: "1d6",
        damageTypes: ["slashing"],
        naturalPrimary: true,
        naturalCount: 2,
      };
      const wing: StrikeItemInput = {
        id: "wing-1",
        name: "Wing",
        type: "attack",
        subType: "natural",
        damageDice: "1d4",
        damageTypes: ["bludgeoning"],
        naturalPrimary: false,
        naturalCount: 2,
      };
      const sword: StrikeItemInput = {
        id: "temple-sword",
        name: "Temple Sword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        held: "1h",
        damageDice: "1d8",
        damageTypes: ["slashing"],
        properties: ["mnk"],
      };
      const offDagger: StrikeItemInput = {
        id: "off-dagger",
        name: "Dagger",
        type: "weapon",
        equipped: true,
        weaponSubtype: "light",
        held: "offhand",
        damageDice: "1d4",
        damageTypes: ["piercing"],
      };

      const actor: StrikeActorState = {
        bab: 6,
        level: 6,
        abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 2, cha: 0 },
        classes: { monkUnchained: 6 },
        weaponChoices: { feralCombatTraining: ["claw"] },
      };

      // Feral Combat Training allows Claws in Flurry (BAB 6 -> 2 iteratives + 1 Flurry = 3 attacks)
      const fctStrikes = buildUnifiedStrikes(actor, [claw, wing], {
        flurryOfBlows: true,
        options: ["self:feat:feral-combat-training"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      const clawStrike = fctStrikes.find((s) => s.sourceItemId === "claw-1")!;
      expect(clawStrike.attacks.filter((a) => a.tag === "Flurry")).toHaveLength(1);
      expect(clawStrike.attacks).toHaveLength(3);

      // Flurry forbids TWF off-hand attacks and mixed weapon + secondary natural routines
      const flurryWithOffhand = buildUnifiedStrikes(actor, [sword, offDagger], {
        flurryOfBlows: true,
        twoWeaponFighting: true,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      const offStrike = flurryWithOffhand.find((s) => s.sourceItemId === "off-dagger")!;
      expect(offStrike.attacks).toHaveLength(0);

      const mixedDuringFlurry = buildCombinedFullAttackRoutine(
        actor,
        [sword, claw],
        { flurryOfBlows: true },
        "mixed",
      );
      expect(mixedDuringFlurry).toBeNull();

      // Haste is granted to primary Claw, NEVER to secondary Wing (CombatRules.lean:77)
      const hastedNaturals = buildUnifiedStrikes(
        { bab: 6, level: 6, abilityMods: { str: 4, dex: 2, con: 2, int: 0, wis: 0, cha: 0 } },
        [claw, wing],
        { haste: true, hasteAttackItemId: "wing-1", includeUnarmed: false, includeManeuvers: false },
      );
      const wingStrike = hastedNaturals.find((s) => s.sourceItemId === "wing-1")!;
      expect(wingStrike.attacks.some((a) => a.kind === "haste")).toBe(false);
    });

    it("emits canonical weapon & target predicates and wires flags['pf1-next'].subsystemsHub + kinetic-blast-damage", () => {
      const rapier: StrikeItemInput = {
        id: "rapier-1",
        name: "Rapier",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        held: "1h",
        damageDice: "1d6",
        damageTypes: ["piercing"],
        rules: [
          {
            key: "FlatModifier",
            selector: "melee-attack",
            value: 2,
            bonusType: "untyped",
            sourceTag: "test:swash-piercing",
            label: "Swash Piercing Check",
            predicate: ["item:melee", "item:piercing", "item:light-or-1h-piercing"],
          },
          {
            key: "FlatModifier",
            selector: "melee-damage",
            value: 3,
            bonusType: "untyped",
            sourceTag: "test:slayer-studied",
            label: "Studied Target",
            predicate: ["target:studied-by-self"],
          },
          {
            key: "FlatModifier",
            selector: "melee-attack",
            value: 2,
            bonusType: "insight",
            sourceTag: "test:ranger-quarry",
            label: "Quarry",
            predicate: ["target:quarry-by-self"],
          },
        ],
      };

      const actor: StrikeActorState = {
        bab: 5,
        level: 5,
        abilityMods: { str: 2, dex: 4, con: 2, int: 0, wis: 0, cha: 2 },
        activeOptions: ["self:mode:studied-target", "self:mode:quarry"],
      };
      const [rapierStrike] = buildUnifiedStrikes(actor, [rapier], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // BAB 5 + Str 2 + Swash(2) + Quarry(2) = 11
      expect(rapierStrike!.breakdown.attackTotal).toBe(11);
      // Str 2 + Studied(3) = 5
      expect(rapierStrike!.breakdown.damageTotal).toBe(5);

      // Subsystems Hub: Kineticist Elemental Overflow + kinetic-blast-damage selector
      const blast: StrikeItemInput = {
        id: "fire-blast",
        name: "Fire Kinetic Blast",
        type: "weapon",
        subType: "kinetic-blast",
        equipped: true,
        weaponSubtype: "ranged",
        held: "ranged",
        damageDice: "3d6",
        damageTypes: ["fire"],
        isTouch: true,
        rules: [
          {
            key: "FlatModifier",
            selector: "kinetic-blast-damage",
            value: 4,
            bonusType: "untyped",
            sourceTag: "test:blast-con",
            label: "Kinetic Blast Bonus",
          },
        ],
      };
      const kineticist: StrikeActorState = {
        bab: 4,
        level: 6,
        abilityMods: { str: 0, dex: 3, con: 4, int: 0, wis: 0, cha: 0 },
        classes: { kineticist: 6 },
        flags: {
          "pf1-next": {
            subsystemsHub: {
              occult: {
                kineticistCurrentBurn: 2, // L6 -> floor(6/3) = +2 atk, +4 dmg overflow
              },
            },
          },
        },
      };
      const [blastStrike] = buildUnifiedStrikes(kineticist, [blast], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // BAB 4 + Dex 3 + Overflow 2 = 9
      expect(blastStrike!.breakdown.attackTotal).toBe(9);
      // Overflow dmg 4 + kinetic-blast-damage rule 4 = 8
      expect(blastStrike!.breakdown.damageTotal).toBe(8);

      // Subsystems Hub: Medium Champion Spirit Bonus + Mesmerist Painful Stare
      const mediumMesmerist: StrikeActorState = {
        bab: 4,
        level: 6,
        abilityMods: { str: 2, dex: 2, con: 2, int: 0, wis: 0, cha: 3 },
        classes: { medium: 4, mesmerist: 6 },
        flags: {
          "pf1-next": {
            subsystemsHub: {
              occult: {
                mediumSpirit: "champion", // L4 -> +2 spirit bonus atk/dmg + +2 seance boon dmg
                mediumCurrentInfluence: 1,
                mesmeristTargetStaredAt: true, // L6 -> flat +3 + 2d6 precision
                mesmeristTriggerSource: "mesmerist",
                mesmeristAlreadyTriggeredThisRound: false,
              },
            },
          },
        },
      };
      const [mmStrike] = buildUnifiedStrikes(
        mediumMesmerist,
        [{ id: "ls", name: "Longsword", type: "weapon", equipped: true, weaponSubtype: "1h", damageDice: "1d8", damageTypes: ["slashing"] }],
        { includeUnarmed: false, includeManeuvers: false },
      );
      // BAB 4 + Str 2 + Champion Spirit(+2) = 8
      expect(mmStrike!.breakdown.attackTotal).toBe(8);
      // Str 2 + Champion Spirit(+2) + Seance Boon(+2) = 6
      expect(mmStrike!.breakdown.damageTotal).toBe(6);
      const starePart = mmStrike!.damageParts.find((p) => p.label === "Painful Stare");
      expect(starePart).toBeDefined();
      expect(starePart!.category).toBe("precision");
      expect(starePart!.multiplyOnCrit).toBe(false);
      expect(starePart!.formula).toBe("2d6+3");
    });

    it("applies 1.5x 2H & 0.5x off-hand scaling to melee StatReplacement (Finesse Training / Guided)", () => {
      const curveBlade: StrikeItemInput = {
        id: "ecb",
        name: "Elven Curve Blade",
        type: "weapon",
        equipped: true,
        weaponSubtype: "2h",
        held: "2h",
        damageDice: "1d10",
        damageTypes: ["slashing"],
        properties: ["fin"],
      };
      const offDagger: StrikeItemInput = {
        id: "oh-dag",
        name: "Dagger",
        type: "weapon",
        equipped: true,
        weaponSubtype: "light",
        held: "offhand",
        damageDice: "1d4",
        damageTypes: ["piercing"],
      };

      const ucRogue: StrikeActorState = {
        bab: 4,
        level: 5,
        abilityMods: { str: 0, dex: 4, con: 2, int: 0, wis: 0, cha: 0 },
        classes: { rogueUnchained: 5 },
        statReplacements: { "damage:melee": "dex" },
      };

      const [ecbStrike] = buildUnifiedStrikes(ucRogue, [curveBlade], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // 1.5x Dex (+4 -> +6)
      expect(ecbStrike!.breakdown.damageTotal).toBe(6);

      const [ohStrike] = buildUnifiedStrikes(ucRogue, [offDagger], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // 0.5x Dex (+4 -> +2) without Double Slice
      expect(ohStrike!.breakdown.damageTotal).toBe(2);

      const [ohDoubleSlice] = buildUnifiedStrikes(ucRogue, [offDagger], {
        doubleSlice: true,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // 1.0x Dex (+4) with Double Slice
      expect(ohDoubleSlice!.breakdown.damageTotal).toBe(4);
    });

    it("stacks Sacred Weapon & Divine Bond up to +5, prevents formulaIncludesEnh double-counting, and lifts Bane DR tier without double-stacking", () => {
      const plusOneSword: StrikeItemInput = {
        id: "sw-1",
        name: "+1 Longsword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        enh: 1,
        damageDice: "1d8",
        damageTypes: ["slashing"],
        rules: [
          {
            key: "FlatModifier",
            selector: "melee-attack",
            value: 2,
            bonusType: "enhancement",
            sourceTag: "class:warpriest:sacred-weapon:enh",
            label: "Sacred Weapon",
          },
          {
            key: "FlatModifier",
            selector: "melee-damage",
            value: 2,
            bonusType: "enhancement",
            sourceTag: "class:warpriest:sacred-weapon:enh",
            label: "Sacred Weapon",
          },
        ],
      };
      const warpriest: StrikeActorState = {
        bab: 6,
        level: 8,
        abilityMods: { str: 3, dex: 1, con: 2, int: 0, wis: 3, cha: 0 },
        classes: { warpriest: 8 },
      };
      const [swStrike] = buildUnifiedStrikes(warpriest, [plusOneSword], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // +1 permanent + +2 Sacred Weapon = +3 total (+3 lifts DR tier to coldIron + alchemicalSilver!)
      expect(swStrike!.breakdown.attackTotal).toBe(6 + 3 + 3);
      expect(swStrike!.breakdown.damageTotal).toBe(3 + 3);
      expect(swStrike!.drBypassTraits).toContain("coldIron");
      expect(swStrike!.drBypassTraits).toContain("alchemicalSilver");

      // Divine Bond on +4 weapon with +3 bond caps at +5, and formulaIncludesEnh avoids double-counting item.enh (+4)
      const plusFourFormulaSword: StrikeItemInput = {
        id: "db-sword",
        name: "+4 Greatsword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "2h",
        enh: 4,
        formulaIncludesEnh: true,
        damageDice: "2d6+4",
        damageTypes: ["slashing"],
        rules: [
          {
            key: "FlatModifier",
            selector: "melee-attack",
            value: 3,
            bonusType: "enhancement",
            sourceTag: "class:paladin:divine-bond:enh",
            label: "Divine Bond",
          },
          {
            key: "FlatModifier",
            selector: "melee-damage",
            value: 3,
            bonusType: "enhancement",
            sourceTag: "class:paladin:divine-bond:enh",
            label: "Divine Bond",
          },
        ],
      };
      const [dbStrike] = buildUnifiedStrikes(warpriest, [plusFourFormulaSword], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // Attack gets full +5 capped enhancement (6 BAB + 3 Str + 5 enh = 14)
      expect(dbStrike!.breakdown.attackTotal).toBe(14);
      // Damage adds ONLY the +1 delta above already-included +4 (1.5x Str = 4, +1 enh delta = 5; formula folds 2d6+4 + 5 = 2d6+9!)
      expect(dbStrike!.breakdown.damageTotal).toBe(5);
      expect(dbStrike!.damageParts[0]!.formula).toBe("2d6+9");

      // Inquisitor Bane (`weapon-effective-enh-bane`) lifts +1 weapon -> +3 DR bypass WITHOUT double-stacking on matching Bane weapon
      const baneRuleSword: StrikeItemInput = {
        id: "bane-sw",
        name: "+1 Evil Outsider Bane Longsword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        enh: 1,
        damageDice: "1d8",
        damageTypes: ["slashing"],
        specialQualities: ["Bane (Outsider Evil)"],
        rules: [
          {
            key: "FlatModifier",
            selector: "weapon-effective-enh-bane",
            value: 2,
            bonusType: "untyped",
            sourceTag: "class:inquisitor:bane",
            label: "Inquisitor Bane",
          },
        ],
      };
      // Matching target: weapon Bane (+2) already active -> Inquisitor Bane must NOT double-stack (+1 + 2 = +3, not +5!)
      const [matchedBane] = buildUnifiedStrikes(warpriest, [baneRuleSword], {
        options: ["target:type:outsider", "target:subtype:evil"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(matchedBane!.breakdown.attackTotal).toBe(6 + 3 + 3);
      expect(matchedBane!.drBypassTraits).toContain("coldIron");
      expect(matchedBane!.drBypassTraits).not.toContain("good");

      // Non-matching weapon Bane target: Inquisitor Bane (+2) applies and lifts +1 -> +3 DR bypass
      const [inqOnlyBane] = buildUnifiedStrikes(warpriest, [baneRuleSword], {
        options: ["target:type:dragon"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(inqOnlyBane!.breakdown.attackTotal).toBe(6 + 3 + 3);
      expect(inqOnlyBane!.drBypassTraits).toContain("coldIron");
    });

    it("scales weapon damage dice using Paizo May 2015 FAQ scaleDamageDieBySize (2d6 -> 3d6 -> 4d6, 1d8 -> 2d6, Strong Jaw Gargantuan doubling)", () => {
      const gs: StrikeItemInput = {
        id: "gs",
        name: "Greatsword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "2h",
        size: "med",
        damageDice: "2d6",
        damageTypes: ["slashing"],
        rules: [
          {
            key: "DamageDice",
            selector: "melee-damage",
            damageType: "slashing",
            category: "weapon-base",
            sizeStepDelta: { steps: 1, kind: "actual" },
            sourceTag: "spell:enlarge-person",
            label: "Enlarge Person",
          },
          {
            key: "DamageDice",
            selector: "melee-damage",
            damageType: "slashing",
            category: "weapon-base",
            sizeStepDelta: { steps: 1, kind: "effective" },
            sourceTag: "spell:lead-blades",
            label: "Lead Blades",
          },
        ],
      };
      const actor: StrikeActorState = {
        bab: 5,
        level: 5,
        size: "med",
        abilityMods: { str: 4, dex: 1, con: 2, int: 0, wis: 0, cha: 0 },
      };
      const [gsStrike] = buildUnifiedStrikes(actor, [gs], { includeUnarmed: false, includeManeuvers: false });
      // May 2015 FAQ: Med 2d6 +1 actual -> 3d6, +1 effective -> 4d6!
      expect(gsStrike!.damageParts[0]!.dice).toBe("4d6");

      const ls: StrikeItemInput = {
        id: "ls",
        name: "Longsword",
        type: "weapon",
        equipped: true,
        weaponSubtype: "1h",
        size: "med",
        damageDice: "1d8",
        damageTypes: ["slashing"],
        rules: [
          {
            key: "DamageDice",
            selector: "melee-damage",
            damageType: "slashing",
            category: "weapon-base",
            sizeStepDelta: { steps: 1, kind: "effective" },
            sourceTag: "spell:lead-blades",
            label: "Lead Blades",
          },
        ],
      };
      const [lsStrike] = buildUnifiedStrikes(actor, [ls], { includeUnarmed: false, includeManeuvers: false });
      // May 2015 FAQ: Med 1d8 +1 effective -> 2d6 (NOT 1d10!)
      expect(lsStrike!.damageParts[0]!.dice).toBe("2d6");

      // Gargantuan natural attack + Strong Jaw doubles dice (4d6 -> 8d6)
      const grgClaw: StrikeItemInput = {
        id: "grg-claw",
        name: "Claw",
        type: "attack",
        subType: "natural",
        size: "grg",
        damageDice: "4d6",
        damageTypes: ["slashing"],
        naturalPrimary: true,
        rules: [
          {
            key: "DamageDice",
            selector: "melee-damage",
            damageType: "slashing",
            category: "weapon-base",
            sizeStepDelta: { steps: 2, kind: "effective" },
            sourceTag: "spell:strong-jaw",
            label: "Strong Jaw",
          },
        ],
      };
      const [grgStrike] = buildUnifiedStrikes(
        { ...actor, size: "grg" },
        [grgClaw],
        { includeUnarmed: false, includeManeuvers: false },
      );
      expect(grgStrike!.damageParts[0]!.dice).toBe("8d6");
    });
  });

  /* ======================================================================== */
  /*  2. damage-pipeline.ts                                                   */
  /* ======================================================================== */
  describe("2. damage-pipeline.ts", () => {
    it("resolves flat damage modifiers in a unified BonusLedger before bucketing (no cross-bucket morale/same-source stacking, clean negative offset)", () => {
      // Duplicate morale bonuses split across multiplied & non-multiplied buckets must NOT cross-stack!
      const res = resolveDamagePipeline({
        instances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 10 }],
        damageModifiers: [
          { target: "damage", bonusType: "morale", value: 2, sourceTag: "spell:good-hope", sourceLabel: "Good Hope", multiplyOnCrit: true },
          { target: "damage", bonusType: "morale", value: 2, sourceTag: "spell:heroism-dmg", sourceLabel: "Morale Non-Mult", multiplyOnCrit: false },
          { target: "damage", bonusType: "untyped", value: 3, sourceTag: "shared:source", sourceLabel: "Shared A", multiplyOnCrit: true },
          { target: "damage", bonusType: "untyped", value: 3, sourceTag: "shared:source", sourceLabel: "Shared B", isPrecision: true },
        ],
      });
      // Weapon 10 + morale 2 (second shadowed) + shared 3 (second shadowed) = 15 (NOT 20!)
      expect(res.finalHpDamage).toBe(15);
      expect(res.shadowedModifiers.length).toBeGreaterThanOrEqual(2);

      // Negative multiplied modifier offsets positive non-multiplied modifier cleanly
      const offsetRes = resolveDamagePipeline({
        instances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 2 }],
        damageModifiers: [
          { target: "damage", bonusType: "penalty", value: -5, sourceTag: "cond:enfeebled", sourceLabel: "Penalty", multiplyOnCrit: true },
          { target: "damage", bonusType: "untyped", value: 4, sourceTag: "feat:bonus", sourceLabel: "Non-Mult Bonus", multiplyOnCrit: false },
        ],
      });
      // 2 - 5 + 4 = 1 lethal (NOT 1 nonlethal + 4 = 5!)
      expect(offsetRes.finalHpDamage).toBe(1);
      expect(offsetRes.nonlethalDamage).toBe(0);
    });

    it("preserves per-hit enhancement and adamantine DR bypass in Clustered Shots with mixed arrows", () => {
      // +3 arrow (15 dmg) + mundane +0 arrow (8 dmg) vs DR 10/cold iron:
      // +3 arrow bypasses DR/cold iron -> 15; mundane arrow takes min(8, 10) = 8 -> 0; total = 15!
      const mixedEnh = resolveClusteredDamagePipeline({
        hits: [
          {
            hitLabel: "Arrow 1 (+3)",
            instances: [{ category: "weapon-base", damageType: "piercing", fixedAmount: 15 }],
            enhancementBonus: 3,
            isMagical: true,
          },
          {
            hitLabel: "Arrow 2 (Mundane)",
            instances: [{ category: "weapon-base", damageType: "piercing", fixedAmount: 8 }],
            enhancementBonus: 0,
            isMagical: false,
          },
        ],
        targetDefense: {
          dr: [{ value: 10, bypassTraits: ["coldIron"], bypassLogic: "or" }],
        },
        enhancementBonus: 0,
      });
      expect(mixedEnh.finalHpDamage).toBe(15);
      expect(mixedEnh.defenseAudit.drApplied).toBe(8);

      // Adamantine arrow (15 dmg) + mundane arrow (15 dmg) vs DR 10/adamantine:
      // Adamantine arrow bypasses DR -> 15; mundane arrow reduced by DR 10 -> 5; total = 20!
      const mixedAdam = resolveClusteredDamagePipeline({
        hits: [
          {
            hitLabel: "Adamantine Arrow",
            instances: [{ category: "weapon-base", damageType: "piercing", fixedAmount: 15 }],
            isActualAdamantine: true,
          },
          {
            hitLabel: "Mundane Arrow",
            instances: [{ category: "weapon-base", damageType: "piercing", fixedAmount: 15 }],
            isActualAdamantine: false,
          },
        ],
        targetDefense: {
          dr: [{ value: 10, bypassTraits: ["adamantine"], bypassLogic: "or" }],
        },
      });
      expect(mixedAdam.finalHpDamage).toBe(20);
      expect(mixedAdam.defenseAudit.drApplied).toBe(10);
    });
  });

  /* ======================================================================== */
  /*  3. action-resolver.ts                                                   */
  /* ======================================================================== */
  describe("3. action-resolver.ts", () => {
    it("never strips non-critical Mounted Spirited Charge (x3) damage on immuneCritical targets", () => {
      const res = resolveAction({
        actionName: "Mounted Lance Charge",
        attackKind: "melee",
        baseAttackBonus: 10,
        critThreatMin: 20,
        critMultiplier: 3,
        extraDamageMultipliers: [2, 2], // Lance Charge x2 + Spirited Charge x2 -> additive x3
        damageInstances: [
          { category: "weapon-base", damageType: "piercing", fixedAmount: 17, label: "Lance" },
        ],
        target: {
          tokenId: "elem-1",
          name: "Earth Elemental",
          ac: 15,
          touchAc: 10,
          flatFootedAc: 15,
          defense: { immuneCritical: true },
        },
        rng: createActionRng([10]), // Non-crit hit (10 + 10 = 20 >= 15)
      });
      expect(res.attacks[0]!.hitStatus).toBe("hit");
      expect(res.totalFinalHpDamage).toBe(51);
      expect(res.attacks[0]!.damage!.auditLines.every((l) => !l.isCritBonus)).toBe(true);
    });

    it("applies per-attack grip Power Attack multipliers on heterogeneous full attacks (2H primary + secondary natural bite + off-hand)", () => {
      const res = resolveAction({
        actionName: "Mixed Full Attack",
        attackKind: "melee",
        bab: 8, // PA scaleTier = 1 + floor(8/4) = 3 -> 2H = +9, 1H = +6, offhand/secondary = +3
        baseAttackBonus: 12,
        weaponGrip: "2h",
        fullAttack: true,
        toggles: { powerAttack: true },
        attacks: [
          {
            label: "Greatsword",
            weaponGrip: "2h",
            damageInstances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 10 }],
          },
          {
            label: "Bite (2nd)",
            isNaturalAttack: true,
            extraModifier: -5,
            damageInstances: [{ category: "weapon-base", damageType: "piercing", fixedAmount: 5 }],
          },
          {
            label: "Off-Hand Dagger",
            weaponGrip: "offhand",
            damageInstances: [{ category: "weapon-base", damageType: "piercing", fixedAmount: 4 }],
          },
        ],
        damageInstances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 10 }],
        target: { tokenId: "t1", name: "Dummy", ac: 10, touchAc: 10, flatFootedAc: 10 },
        rng: createActionRng([10, 15, 10]),
      });
      // Greatsword: 10 + 9 (2H PA) = 19
      expect(res.attacks[0]!.finalHpDamage).toBe(19);
      // Secondary Bite: 5 + 3 (secondary natural PA) = 8
      expect(res.attacks[1]!.finalHpDamage).toBe(8);
      // Off-hand Dagger: 4 + 3 (offhand PA) = 7
      expect(res.attacks[2]!.finalHpDamage).toBe(7);
    });

    it("strips vital-strike on full attacks and 1PP charges, permits EitR Savage Charge, and never stacks Vital/Improved/Greater", () => {
      const multiVsInstances = [
        { category: "weapon-base" as const, damageType: "slashing", fixedAmount: 10 },
        { category: "vital-strike" as const, damageType: "slashing", fixedAmount: 7, label: "Vital Strike" },
        { category: "vital-strike" as const, damageType: "slashing", fixedAmount: 14, label: "Improved Vital Strike" },
        { category: "vital-strike" as const, damageType: "slashing", fixedAmount: 21, label: "Greater Vital Strike" },
      ];
      const target = { tokenId: "t1", name: "Orc", ac: 10, touchAc: 10, flatFootedAc: 10 };

      // Full attack strips ALL vital-strike instances
      const fullRes = resolveAction({
        actionName: "Full Attack",
        attackKind: "melee",
        bab: 6,
        baseAttackBonus: 10,
        fullAttack: true,
        damageInstances: multiVsInstances,
        target,
        rng: createActionRng([10, 10]),
      });
      expect(fullRes.attacks[0]!.finalHpDamage).toBe(10);
      expect(fullRes.attacks[1]!.finalHpDamage).toBe(10);

      // 1PP Charge strips vital-strike
      const charge1pp = resolveAction({
        actionName: "Charge",
        attackKind: "melee",
        baseAttackBonus: 10,
        toggles: { charge: true },
        damageInstances: multiVsInstances,
        target,
        rng: createActionRng([10]),
      });
      expect(charge1pp.totalFinalHpDamage).toBe(10);

      // EitR 2021 + Savage Charge on Charge allows ONLY the single highest tier (Greater Vital Strike = 21)
      const chargeEitr = resolveAction({
        actionName: "Savage Charge",
        attackKind: "melee",
        baseAttackBonus: 10,
        rulesetVariant: "eitr_2021",
        rollOptions: ["self:feat:savage-charge"],
        toggles: { charge: true },
        damageInstances: multiVsInstances,
        target,
        rng: createActionRng([10]),
      });
      expect(chargeEitr.totalFinalHpDamage).toBe(31); // 10 base + 21 Greater Vital Strike only (NOT 10+7+14+21=52!)
    });

    it("allows Swashbuckler Opportune Parry on iterative melee attacks up to remaining panache + AoO budget", () => {
      const res = resolveAction({
        actionName: "Full Attack vs Swashbuckler",
        attackKind: "melee",
        bab: 11,
        baseAttackBonus: 11,
        fullAttack: true,
        damageInstances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 12 }],
        target: { tokenId: "swash", name: "Swashbuckler", ac: 15, touchAc: 15, flatFootedAc: 10 },
        defenderParryReaction: {
          weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"], name: "Rapier" },
          panacheRemaining: 2,
          aoosRemaining: 2,
          attackerSize: "med",
          defenderSize: "med",
          parryAttackBonus: 15,
          parryD20Rolls: [15, 15, 15],
        },
        rng: createActionRng([10, 15, 18]), // Attack totals: 21, 21, 19 (all would hit AC 15)
      });
      // Attacks 0 and 1 are both parried (panache 2 -> 1 -> 0, AoO 2 -> 1 -> 0); Attack 2 lands!
      expect(res.attacks[0]!.parryReaction?.attackNegated).toBe(true);
      expect(res.attacks[1]!.parryReaction?.attackNegated).toBe(true);
      expect(res.attacks[2]!.parryReaction).toBeUndefined();
      expect(res.attacks[2]!.hitStatus).toBe("hit");
      expect(res.totalFinalHpDamage).toBe(12);
    });

    it("fixes Mirror Image with See Invisibility & Darkness/Fog and wires evaluateConcealmentMissChance (Blink + Displacement = 60%, Entropic Shield)", () => {
      // Invisible target + Mirror Image + attacker with See Invisibility:
      // 0% concealment AND Mirror Image STILL APPLIES (roll 2 on 1d4 pops a figment!).
      const seeInvisRes = resolveAction({
        actionName: "Longsword vs Invis Mirror Image",
        attackKind: "melee",
        baseAttackBonus: 12,
        damageInstances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 10 }],
        concealmentCounters: { seeInvisibility: true },
        target: {
          tokenId: "mage",
          name: "Invisible Mage",
          ac: 15,
          touchAc: 12,
          flatFootedAc: 13,
          invisible: true,
          mirrorImages: 3,
        },
        rng: createActionRng([10, 2]), // d20=10 hits AC 15; Mirror Image d4=2 pops figment!
      });
      expect(seeInvisRes.attacks[0]!.concealment).toBeNull();
      expect(seeInvisRes.attacks[0]!.hitStatus).toBe("mirror-image-popped");
      expect(seeInvisRes.finalMirrorImagesRemaining).toBe(2);

      // Unseen target in Darkness + Mirror Image -> Mirror Image is BYPASSED (hits real target after passing 50% concealment)
      const darknessRes = resolveAction({
        actionName: "Longsword in Darkness",
        attackKind: "melee",
        baseAttackBonus: 12,
        damageInstances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 10 }],
        target: {
          tokenId: "mage",
          name: "Darkness Mage",
          ac: 15,
          touchAc: 12,
          flatFootedAc: 13,
          mirrorImages: 4,
          senseState: { inMundaneDarkness: true },
        },
        rng: createActionRng([10, 80]), // d20=10 hits AC; d100=80 beats 50% concealment; Mirror Image bypassed!
      });
      expect(darknessRes.attacks[0]!.concealment?.requiredPercent).toBe(50);
      expect(darknessRes.attacks[0]!.mirrorImage).toBeNull();
      expect(darknessRes.attacks[0]!.hitStatus).toBe("hit");
      expect(darknessRes.finalMirrorImagesRemaining).toBe(4);

      // Blink + Displacement yields exact 60% miss chance via evaluateConcealmentMissChance
      const blinkDispRes = resolveAction({
        actionName: "Longsword vs Blink+Displacement",
        attackKind: "melee",
        baseAttackBonus: 12,
        damageInstances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 10 }],
        target: {
          tokenId: "mage",
          name: "Blinking Displaced Mage",
          ac: 15,
          touchAc: 12,
          flatFootedAc: 13,
          concealmentSources: [{ kind: "blink" }, { kind: "displacement" }],
        },
        rng: createActionRng([10, 55]), // d100=55 <= 60% -> concealment miss!
      });
      expect(blinkDispRes.attacks[0]!.concealment?.requiredPercent).toBe(60);
      expect(blinkDispRes.attacks[0]!.hitStatus).toBe("concealment-miss");

      // Entropic Shield gives 20% miss chance vs ranged, 0% vs melee
      const entropicRanged = resolveAction({
        actionName: "Longbow vs Entropic Shield",
        attackKind: "ranged",
        baseAttackBonus: 12,
        damageInstances: [{ category: "weapon-base", damageType: "piercing", fixedAmount: 10 }],
        target: {
          tokenId: "cleric",
          name: "Cleric",
          ac: 15,
          touchAc: 12,
          flatFootedAc: 13,
          concealmentSources: [{ kind: "entropicShield" }],
        },
        rng: createActionRng([10, 15]), // d100=15 <= 20% -> miss!
      });
      expect(entropicRanged.attacks[0]!.concealment?.requiredPercent).toBe(20);
      expect(entropicRanged.attacks[0]!.hitStatus).toBe("concealment-miss");

      const entropicMelee = resolveAction({
        actionName: "Sword vs Entropic Shield",
        attackKind: "melee",
        baseAttackBonus: 12,
        damageInstances: [{ category: "weapon-base", damageType: "slashing", fixedAmount: 10 }],
        target: {
          tokenId: "cleric",
          name: "Cleric",
          ac: 15,
          touchAc: 12,
          flatFootedAc: 13,
          concealmentSources: [{ kind: "entropicShield" }],
        },
        rng: createActionRng([10]),
      });
      expect(entropicMelee.attacks[0]!.concealment).toBeNull();
      expect(entropicMelee.attacks[0]!.hitStatus).toBe("hit");
    });
  });

  /* ======================================================================== */
  /*  4. spell-resolver.ts                                                    */
  /* ======================================================================== */
  describe("4. spell-resolver.ts", () => {
    it("enforces Rage, Bloodrage (unless Bloodcasting), Inspired Rage, AMF, and Polymorph V/S/M lockouts", () => {
      const target = {
        id: "t1",
        name: "Goblin",
        disposition: "hostile" as const,
        saves: { fort: 2, ref: 3, will: 0 },
      };

      // Barbarian Rage blocks spellcasting
      const raged = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: { name: "Ragecaster", casterLevel: 6, isRaging: true },
        sr: true,
        damageParts: [{ amount: 20, damageType: "fire" }],
        targets: [target],
      });
      expect(raged.blocked).toBe(true);
      expect(raged.outcomes).toHaveLength(0);

      // Bloodrage without Bloodcasting blocks; with Bloodcasting + Bloodrager spell allows; non-Bloodrager spell blocks
      const brNoBc = resolveSpellCast({
        spellName: "Burning Hands",
        spellLevel: 1,
        caster: { name: "Bloodrager", casterLevel: 4, isBloodraging: true, hasBloodcasting: false },
        sr: true,
        damageParts: [{ amount: 10, damageType: "fire" }],
        targets: [target],
      });
      expect(brNoBc.blocked).toBe(true);

      const brWithBc = resolveSpellCast({
        spellName: "Burning Hands",
        spellLevel: 1,
        caster: { name: "Bloodrager", casterLevel: 4, isBloodraging: true, hasBloodcasting: true },
        isBloodragerSpell: true,
        sr: true,
        damageParts: [{ amount: 10, damageType: "fire" }],
        targets: [target],
      });
      expect(brWithBc.blocked).toBeUndefined();
      expect(brWithBc.outcomes[0]!.finalHpDamage).toBe(10);

      const brNonBrSpell = resolveSpellCast({
        spellName: "Wizard Fireball",
        spellLevel: 3,
        caster: { name: "Bloodrager/Wizard", casterLevel: 5, isBloodraging: true, hasBloodcasting: true },
        isBloodragerSpell: false,
        sr: true,
        damageParts: [{ amount: 10, damageType: "fire" }],
        targets: [target],
      });
      expect(brNonBrSpell.blocked).toBe(true);

      // Skald Inspired Rage blocks spellcasting
      const skaldBlocked = resolveSpellCast({
        spellName: "Magic Missile",
        spellLevel: 1,
        caster: { name: "Ally Wizard", casterLevel: 5, isInspiredRage: true },
        sr: true,
        damageParts: [{ amount: 10, damageType: "force" }],
        targets: [target],
      });
      expect(skaldBlocked.blocked).toBe(true);

      // AMF blocks cast (caster in AMF) and protects target (target in AMF)
      const amfCaster = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: { name: "Wizard", casterLevel: 6, inAntimagicField: true },
        sr: true,
        damageParts: [{ amount: 20, damageType: "fire" }],
        targets: [target],
      });
      expect(amfCaster.blocked).toBe(true);

      const amfTarget = resolveSpellCast({
        spellName: "Fireball",
        spellLevel: 3,
        caster: { name: "Wizard", casterLevel: 6 },
        sr: true,
        damageParts: [{ amount: 20, damageType: "fire" }],
        targets: [{ ...target, inAntimagicField: true }],
      });
      expect(amfTarget.outcomes[0]!.affected).toBe(false);
      expect(amfTarget.outcomes[0]!.finalHpDamage).toBe(0);

      // Polymorph V/S lockout blocks spell with verbal component in beast form
      const polyBlocked = resolveSpellCast({
        spellName: "Call Lightning",
        spellLevel: 3,
        caster: {
          name: "Druid",
          casterLevel: 6,
          polymorphRestrictions: {
            canSpeak: false,
            canPerformSomatic: false,
            canAccessMaterialComponents: false,
            canBypassInexpensiveMaterials: false,
          },
        },
        components: { verbal: true, somatic: true },
        sr: true,
        damageParts: [{ amount: 15, damageType: "electricity" }],
        targets: [target],
      });
      expect(polyBlocked.blocked).toBe(true);
    });

    it("never multiplies isPrecision on multi-ray crit, applies volley precision once to first hitting ray, and blocks damage while shadowOutcome is pending", () => {
      // 3-ray Scorching Ray (14 fire + 20 fire Sneak Attack), Ray 1 crits x2, Rays 2 & 3 hit -> [48, 14, 14] = 76!
      const scorch = resolveSpellCast({
        spellName: "Scorching Ray",
        spellLevel: 2,
        caster: { name: "Arcane Trickster", casterLevel: 11 },
        sr: false,
        damageParts: [
          { amount: 14, damageType: "fire", label: "Scorching Ray" },
          { amount: 20, damageType: "fire", isPrecision: true, label: "Sneak Attack" },
        ],
        touchAttack: {
          kind: "ranged-touch",
          bonus: 12,
          critThreatMin: 20,
          critMultiplier: 2,
          projectileCount: 3,
        },
        targets: [
          {
            id: "t1",
            name: "Ogre",
            disposition: "hostile",
            saves: { fort: 6, ref: 1, will: 2 },
            touchAc: 10,
            preRolled: {
              // Ray 1: nat 20 threat + 15 confirm; Ray 2: 12 hit; Ray 3: 14 hit
              attackRolls: [20, 15, 12, 14],
            },
          },
        ],
      });
      const out = scorch.outcomes[0]!;
      expect(out.touchAttacks!.map((r) => r.finalHpDamage)).toEqual([48, 14, 14]);
      expect(out.finalHpDamage).toBe(76);

      // Multi-ray Shadow Evocation with pending disbelief must NOT eagerly resolve damage!
      const pendingShadow = resolveSpellCast({
        spellName: "Shadow Scorching Ray",
        spellLevel: 5,
        caster: { name: "Shadow Mage", casterLevel: 11, isNpc: true },
        sr: false,
        saveResolutionMode: "prompt-all",
        shadowMagic: { spellKey: "shadow_evocation", disbeliefDc: 20 },
        damageParts: [{ amount: 14, damageType: "fire" }],
        touchAttack: { kind: "ranged-touch", bonus: 12, projectileCount: 2 },
        targets: [
          {
            id: "pc1",
            name: "Hero",
            disposition: "hostile",
            isNpc: false,
            saves: { fort: 5, ref: 5, will: 5 },
            touchAc: 10,
            preRolled: { attackRolls: [15, 15] },
          },
        ],
      });
      expect(pendingShadow.outcomes[0]!.shadow?.status).toBe("pending");
      expect(pendingShadow.outcomes[0]!.damage).toBeNull();
      expect(pendingShadow.outcomes[0]!.finalHpDamage).toBe(0);
    });

    it("enforces Shadow Magic always-SR, 0% disbelieved nondamaging reality, object auto-disbelief, Mirror Image in Darkness, ooze/vermin immunity, and Mesmerist Stare + Psychic Inception", () => {
      // Shadow Magic ALWAYS allows SR even if `input.sr === false` (CRB pp. 340-341)
      const shadowSr = resolveSpellCast({
        spellName: "Shadow Acid Arrow",
        spellLevel: 4,
        caster: { name: "Wizard", casterLevel: 8 },
        sr: false,
        shadowMagic: { spellKey: "shadow_conjuration", disbeliefDc: 18 },
        damageParts: [{ amount: 10, damageType: "acid" }],
        targets: [
          {
            id: "drow",
            name: "Drow",
            disposition: "hostile",
            saves: { fort: 4, ref: 4, will: 4 },
            sr: 25,
            preRolled: { sr: 5 }, // 5 + 8 = 13 < 25 -> resisted!
          },
        ],
      });
      expect(shadowSr.srApplies).toBe(true);
      expect(shadowSr.outcomes[0]!.sr.checked).toBe(true);
      expect(shadowSr.outcomes[0]!.sr.status).toBe("resisted");
      expect(shadowSr.outcomes[0]!.affected).toBe(false);

      // Disbelieved nondamaging Shadow Evocation uses disbelievedMultiplier = 0% AND object auto-disbelieves!
      const shadowNonDmg = resolveSpellCast({
        spellName: "Shadow Darkness",
        spellLevel: 5,
        caster: { name: "Wizard", casterLevel: 10 },
        sr: true,
        shadowMagic: { spellKey: "shadow_evocation", disbeliefDc: 20, isDamaging: false },
        targets: [
          {
            id: "crate",
            name: "Wooden Crate",
            disposition: "neutral",
            isObject: true,
            saves: { fort: 0, ref: 0, will: 0 },
          },
        ],
      });
      expect(shadowNonDmg.outcomes[0]!.shadow?.disbelieved).toBe(true);
      expect(shadowNonDmg.outcomes[0]!.shadow?.checked).toBe(false);
      expect(shadowNonDmg.outcomes[0]!.shadow?.realityMultiplier).toBe(0);
      expect(shadowNonDmg.outcomes[0]!.shadow?.realityPercent).toBe(0);

      // Mirror Image bypassed in Darkness on touch spell
      const darkTouch = resolveSpellCast({
        spellName: "Scorching Ray",
        spellLevel: 2,
        caster: { name: "Wizard", casterLevel: 7 },
        sr: false,
        damageParts: [{ amount: 12, damageType: "fire" }],
        touchAttack: { kind: "ranged-touch", bonus: 10, projectileCount: 1 },
        targets: [
          {
            id: "t1",
            name: "Dark Mage",
            disposition: "hostile",
            saves: { fort: 2, ref: 2, will: 5 },
            touchAc: 10,
            mirrorImages: 4,
            concealmentSources: [{ kind: "darkness" }],
            preRolled: { attackRolls: [12] },
          },
        ],
        rng: createSpellRng([80]), // passes 50% darkness concealment -> Mirror Image bypassed!
      });
      expect(darkTouch.outcomes[0]!.touchAttacks![0]!.hitRealTarget).toBe(true);
      expect(darkTouch.outcomes[0]!.mirrorImagesRemaining).toBe(4);
      expect(darkTouch.outcomes[0]!.finalHpDamage).toBe(12);

      // Ooze and mindless Vermin are immune to mind-affecting spells; intelligent Vermin (`mindless: false`) is NOT
      const mindSpell = resolveSpellCast({
        spellName: "Hold Monster",
        spellLevel: 5,
        caster: { name: "Bard", casterLevel: 10 },
        sr: false,
        spellContext: { descriptors: ["mind-affecting", "compulsion"] },
        save: { type: "will", dc: 18, effect: "negates" },
        conditions: [{ conditionId: "paralyzed", applyOn: "fail" }],
        targets: [
          { id: "ooze1", name: "Gelatinous Cube", disposition: "hostile", saves: { fort: 5, ref: 0, will: 0 }, defenses: { creatureTypes: ["ooze"] } },
          { id: "verm1", name: "Giant Spider", disposition: "hostile", saves: { fort: 4, ref: 4, will: 0 }, defenses: { creatureTypes: ["vermin"] } },
          { id: "verm2", name: "Awakened Spider", disposition: "hostile", mindless: false, saves: { fort: 4, ref: 4, will: 1 }, defenses: { creatureTypes: ["vermin"] }, preRolled: { save: 5 } },
        ],
      });
      expect(mindSpell.outcomes[0]!.affected).toBe(false);
      expect(mindSpell.outcomes[1]!.affected).toBe(false);
      expect(mindSpell.outcomes[2]!.affected).toBe(true);
      expect(mindSpell.outcomes[2]!.appliedConditions).toHaveLength(1);

      // Mesmerist Hypnotic Stare (-2 Will) + Psychic Inception (50% bypass on Undead)
      const starePass = resolveSpellCast({
        spellName: "Confusion",
        spellLevel: 4,
        caster: { name: "Mesmerist", casterLevel: 7 },
        sr: false,
        spellContext: { descriptors: ["mind-affecting", "compulsion"] },
        save: { type: "will", dc: 17, effect: "negates" },
        conditions: [{ conditionId: "confused", applyOn: "fail" }],
        targets: [
          {
            id: "undead1",
            name: "Vampire Spawn",
            disposition: "hostile",
            isUndead: true,
            saves: { fort: 3, ref: 4, will: 8 }, // 10 + 8 = 18 passes DC 17 normally; with -2 Stare -> 16 FAILS!
            preRolled: { save: 10 },
            mesmeristStare: {
              mesmeristLevel: 7,
              hasPsychicInception: true,
              psychicInceptionRoll: 35, // <= 50 -> bypasses undead mind-affecting immunity!
            },
          },
          {
            id: "undead2",
            name: "Zombie",
            disposition: "hostile",
            isUndead: true,
            saves: { fort: 0, ref: 0, will: 3 },
            preRolled: { save: 5 },
            mesmeristStare: {
              mesmeristLevel: 7,
              hasPsychicInception: true,
              psychicInceptionRoll: 75, // > 50 -> blocked!
            },
          },
        ],
      });
      expect(starePass.outcomes[0]!.affected).toBe(true);
      expect(starePass.outcomes[0]!.save?.saveBonus).toBe(6); // 8 - 2 Hypnotic Stare
      expect(starePass.outcomes[0]!.save?.status).toBe("fail");
      expect(starePass.outcomes[1]!.affected).toBe(false);
    });
  });

  /* ======================================================================== */
  /*  5. polymorph-manager.ts                                                 */
  /* ======================================================================== */
  describe("5. polymorph-manager.ts", () => {
    const baseDruid: PolymorphActorBaseline = {
      actorId: "druid-1",
      name: "Druid",
      baseSize: "med",
      bab: 6,
      abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 18, cha: 10 },
      gear: [],
    };

    it("applies Strong Jaw effectiveWeaponSizeSteps in synthesizeNaturalAttacks (Dire Tiger 2d6 -> 4d6)", () => {
      let state = createPolymorphState(baseDruid);
      const applied = applyPolymorphForm(state, "beast-shape-2-tiger", {
        wildShape: { druidLevel: 8 },
      });
      expect(applied.applied).toBe(true);
      state = applied.state;
      const baseBite = state.naturalAttacks.find((a) => a.name.toLowerCase().includes("bite"))!;
      expect(baseBite.dice).toBe("2d6");

      // Apply Strong Jaw (+2 effective size steps): Large 2d6 -> Huge 3d6 -> Gargantuan 4d6!
      const withStrongJaw = applySizeSpell(state, "strong-jaw");
      const sjBite = withStrongJaw.naturalAttacks.find((a) => a.name.toLowerCase().includes("bite"))!;
      expect(sjBite.dice).toBe("4d6");
    });

    it("recognizes fey-form and undead-anatomy as humanoid forms allowing V/S casting", () => {
      const feyRule: PolymorphFormRule = {
        key: "PolymorphForm",
        subschoolTag: "fey-form" as unknown as PolymorphFormRule["subschoolTag"],
        formName: "Nymph (Fey Form II)",
        targetSize: "med",
        abilityBonuses: { dex: { value: 4, bonusType: "size" } },
        naturalArmorBonus: 0,
        meldGearPolicy: "meld-all-non-constant",
        respectsWildArmorEnchant: false,
        suppressNonPolymorphSizeSpells: true,
      };
      const undeadRule: PolymorphFormRule = {
        key: "PolymorphForm",
        subschoolTag: "undead-anatomy",
        formName: "Ghoul (Undead Anatomy I)",
        targetSize: "med",
        abilityBonuses: { str: { value: 2, bonusType: "size" } },
        naturalArmorBonus: 2,
        meldGearPolicy: "meld-all-non-constant",
        respectsWildArmorEnchant: false,
        suppressNonPolymorphSizeSpells: true,
      };

      const feyRestr = evaluatePolymorphSpellcastingRestrictions(feyRule);
      expect(feyRestr.canSpeak).toBe(true);
      expect(feyRestr.canPerformSomatic).toBe(true);
      expect(feyRestr.verbalRestricted).toBe(false);
      expect(feyRestr.somaticRestricted).toBe(false);

      const undeadRestr = evaluatePolymorphSpellcastingRestrictions(undeadRule);
      expect(undeadRestr.canSpeak).toBe(true);
      expect(undeadRestr.canPerformSomatic).toBe(true);
      expect(undeadRestr.verbalRestricted).toBe(false);
      expect(undeadRestr.somaticRestricted).toBe(false);
    });

    it("suppresses polymorph forms inside Antimagic Field (CRB p. 241), blocks new casts in AMF, and resumes cleanly upon exit", () => {
      const mgr = new PolymorphManager(baseDruid);
      const res = mgr.applyForm("beast-shape-2-tiger", { wildShape: { druidLevel: 8 } });
      expect(res.applied).toBe(true);
      expect(mgr.isPolymorphed).toBe(true);
      expect(mgr.state.effectiveSize).toBe("lg");
      expect(mgr.state.naturalAttacks.length).toBeGreaterThan(0);

      // Enter AMF -> polymorph suppressed, baseline form/size/abilities restored!
      const inAmf = mgr.setAntimagicField(true);
      expect(inAmf.inAntimagicField).toBe(true);
      expect(inAmf.suppressedByAntimagicField).toBe(true);
      expect(inAmf.polymorphActive).toBe(false);
      expect(inAmf.effectiveSize).toBe("med");
      expect(inAmf.abilities.str).toBe(14);
      expect(inAmf.naturalAttacks).toHaveLength(0);

      // Attempting to apply a polymorph form inside AMF is blocked
      const blockedApply = mgr.applyForm("beast-shape-1-wolf", { wildShape: { druidLevel: 8 } });
      expect(blockedApply.applied).toBe(false);

      // Leave AMF -> Dire Tiger Wild Shape resumes cleanly!
      const afterAmf = setAntimagicField(inAmf, false);
      expect(afterAmf.inAntimagicField).toBe(false);
      expect(afterAmf.suppressedByAntimagicField).toBe(false);
      expect(afterAmf.polymorphActive).toBe(true);
      expect(afterAmf.effectiveSize).toBe("lg");
      expect(afterAmf.naturalAttacks.length).toBeGreaterThan(0);
    });
  });
});
