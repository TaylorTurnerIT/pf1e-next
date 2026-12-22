/**
 * Wave C3 (Part 3) — Live Weapon Enchantments & Special Material Mechanics.
 *
 * Verifies live `buildUnifiedStrikes()`, `resolveAction()`, and `resolveDamagePipeline()`
 * behavior across paired positive and adversarial negative cases for:
 * - Burst enchantments (`flamingBurst`, `icyBurst`, `shockingBurst`, `corrosiveBurst`)
 * - `Bane` (`bane`, `bane:<creatureType>`, `baneMatched`, `target:bane-matched`)
 * - `Furious` (`self:mode:rage` / `raging`)
 * - `Agile` (finesse/light Dex damage, off-hand 0.5x, no 1.5x 2H Dex, rejects heavy 2H)
 * - `Alchemical Silver` (-1 slashing/piercing penalty, 0 bludgeoning, 0 Mithral)
 * - `Adamantine` (`ignoresHardnessBelow: 20` on melee or loaded ammo, never launcher)
 * - `Vicious`, `Merciful`, `Menacing`, `Speed` (non-stacking with Haste), `Brilliant Energy`
 *
 * Provenance: original_book_verified: false.
 */

import { describe, expect, it } from "vitest";

import {
  buildUnifiedStrikes,
  resolveAction,
  resolveDamagePipeline,
  createSequenceRng,
  type DamageInstanceSpec,
  type StrikeActorState,
  type StrikeItemInput,
  type UnifiedStrikeViewModel,
} from "../../module/combat-next/index";

function makeFighter(overrides: Partial<StrikeActorState> = {}): StrikeActorState {
  return {
    actorId: "actor-c3",
    bab: 11,
    level: 11,
    size: "med",
    abilityMods: {
      str: 4,
      dex: 2,
      con: 2,
      int: 0,
      wis: 1,
      cha: 0,
    },
    ...overrides,
  };
}

function makeWeapon(overrides: Partial<StrikeItemInput> & { id: string; name: string }): StrikeItemInput {
  return {
    type: "weapon",
    equipped: true,
    carried: true,
    enabled: true,
    weaponSubtype: "1h",
    held: "1h",
    enh: 1,
    damageDice: "1d8",
    damageTypes: ["slashing"],
    critRange: 19,
    critMultiplier: 2,
    ...overrides,
  };
}

function toDamageInstances(strike: UnifiedStrikeViewModel): DamageInstanceSpec[] {
  return strike.damageParts.map((part) => ({
    label: part.label,
    damageType: part.damageTypes[0] ?? "untyped",
    secondaryDamageTypes: part.damageTypes.slice(1),
    category: part.category,
    formula: part.dice,
    flatBonus: part.flat,
    multiplyOnCrit: part.multiplyOnCrit,
    ...(part.scaleWithCritMultiplier !== undefined
      ? { scaleWithCritMultiplier: part.scaleWithCritMultiplier }
      : {}),
  }));
}

describe("Wave C3 — Live Weapon Enchantments & Special Materials", () => {
  describe("1. Burst enchantments (flamingBurst / icyBurst / shockingBurst / corrosiveBurst)", () => {
    it("normalizes camelCase, kebab-case, snake_case, and spaces and emits base 1d6 + crit-burst 1d10 without duplicating base", () => {
      const actor = makeFighter();
      const weapons: StrikeItemInput[] = [
        makeWeapon({
          id: "w-flaming-burst",
          name: "+1 Flaming Burst Longsword",
          specialQualities: ["flamingBurst", "flaming"],
          critMultiplier: 2,
        }),
        makeWeapon({
          id: "w-icy-burst",
          name: "+1 Icy Burst Battleaxe",
          specialQualities: ["icy-burst"],
          critRange: 20,
          critMultiplier: 3,
        }),
        makeWeapon({
          id: "w-shocking-burst",
          name: "+1 Shocking Burst Scythe",
          weaponSubtype: "2h",
          held: "2h",
          damageDice: "2d4",
          specialQualities: ["shocking_burst"],
          critRange: 20,
          critMultiplier: 4,
        }),
        makeWeapon({
          id: "w-corrosive-burst",
          name: "+1 Corrosive Burst Rapier",
          damageTypes: ["piercing"],
          baseTypes: ["rapier"],
          specialQualities: ["Corrosive Burst"],
          critRange: 18,
          critMultiplier: 2,
        }),
      ];

      const strikes = buildUnifiedStrikes(actor, weapons, { includeUnarmed: false, includeManeuvers: false });
      const byId = new Map(strikes.map((s) => [s.sourceItemId, s]));

      const flaming = byId.get("w-flaming-burst")!;
      expect(flaming.damageParts.map((p) => [p.label, p.dice, p.damageTypes[0], p.category, p.multiplyOnCrit])).toEqual([
        ["+1 Flaming Burst Longsword", "1d8", "slashing", "weapon-base", true],
        ["Flaming", "1d6", "fire", "elemental", false],
        ["Flaming Burst", "1d10", "fire", "crit-burst", false],
      ]);
      expect(flaming.damageSummary).toBe("1d8+5 S + 1d6 Fire + 1d10 Fire (crit)");

      const icy = byId.get("w-icy-burst")!;
      expect(icy.damageParts.find((p) => p.category === "elemental")).toMatchObject({
        dice: "1d6",
        damageTypes: ["cold"],
        multiplyOnCrit: false,
      });
      expect(icy.damageParts.find((p) => p.category === "crit-burst")).toMatchObject({
        dice: "1d10",
        damageTypes: ["cold"],
        multiplyOnCrit: false,
        scaleWithCritMultiplier: true,
      });
      expect(icy.damageSummary).toContain("2d10 Cold (crit)");

      const shocking = byId.get("w-shocking-burst")!;
      expect(shocking.damageParts.find((p) => p.category === "elemental")).toMatchObject({
        dice: "1d6",
        damageTypes: ["electricity"],
      });
      expect(shocking.damageParts.find((p) => p.category === "crit-burst")).toMatchObject({
        dice: "1d10",
        damageTypes: ["electricity"],
      });
      expect(shocking.damageSummary).toContain("3d10 Elec (crit)");

      const corrosive = byId.get("w-corrosive-burst")!;
      expect(corrosive.damageParts.find((p) => p.category === "elemental")).toMatchObject({
        dice: "1d6",
        damageTypes: ["acid"],
      });
      expect(corrosive.damageParts.find((p) => p.category === "crit-burst")).toMatchObject({
        dice: "1d10",
        damageTypes: ["acid"],
      });
    });

    it("rolls 0 burst dice on normal hit and scales x2 -> 1d10, x3 -> 2d10, x4 -> 3d10 ONLY on confirmed crits", () => {
      const actor = makeFighter();
      const [flamingX2, icyX3, shockX4] = buildUnifiedStrikes(
        actor,
        [
          makeWeapon({ id: "fb", name: "+1 Flaming Burst Sword", specialQualities: ["flamingBurst"], critMultiplier: 2 }),
          makeWeapon({ id: "ib", name: "+1 Icy Burst Axe", specialQualities: ["icyBurst"], critRange: 20, critMultiplier: 3 }),
          makeWeapon({ id: "sb", name: "+1 Shocking Burst Scythe", specialQualities: ["shockingBurst"], critRange: 20, critMultiplier: 4 }),
        ],
        { includeUnarmed: false, includeManeuvers: false },
      );

      // Normal hit: 0 burst dice!
      const normalHit = resolveDamagePipeline({
        instances: toDamageInstances(flamingX2!),
        isCritical: false,
        critMultiplier: 2,
        rng: createSequenceRng([4, 3]), // 1d8=4 (+5=9), 1d6=3
      });
      expect(normalHit.auditLines.some((l) => l.category === "crit-burst")).toBe(false);
      expect(normalHit.finalHpDamage).toBe(12);

      // x2 confirmed crit -> 1d10 burst
      const critX2 = resolveDamagePipeline({
        instances: toDamageInstances(flamingX2!),
        isCritical: true,
        critMultiplier: 2,
        rng: createSequenceRng([4, 4, 3, 7]), // base 1d8=4+5=9, crit 1d8=4+5=9, flaming 1d6=3, burst 1d10=7
      });
      const burstX2 = critX2.auditLines.find((l) => l.category === "crit-burst")!;
      expect(burstX2.rolls).toEqual([7]);
      expect(burstX2.finalAmount).toBe(7);

      // x3 confirmed crit -> 2d10 burst
      const critX3 = resolveDamagePipeline({
        instances: toDamageInstances(icyX3!),
        isCritical: true,
        critMultiplier: 3,
        rng: createSequenceRng([4, 4, 4, 3, 6, 8]), // base 4, crit x2 (4,4), frost 3, burst (6,8)
      });
      const burstX3 = critX3.auditLines.find((l) => l.category === "crit-burst")!;
      expect(burstX3.rolls).toEqual([6, 8]);
      expect(burstX3.finalAmount).toBe(14);

      // x4 confirmed crit -> 3d10 burst
      const critX4 = resolveDamagePipeline({
        instances: toDamageInstances(shockX4!),
        isCritical: true,
        critMultiplier: 4,
        rng: createSequenceRng([4, 4, 4, 4, 3, 5, 7, 9]), // base 4, crit x3 (4,4,4), shock 3, burst (5,7,9)
      });
      const burstX4 = critX4.auditLines.find((l) => l.category === "crit-burst")!;
      expect(burstX4.rolls).toEqual([5, 7, 9]);
      expect(burstX4.finalAmount).toBe(21);

      // Unconfirmed crit threat via resolveAction -> NO burst dice!
      const unconfirmed = resolveAction({
        actionName: flamingX2!.label,
        attackKind: "melee",
        baseAttackBonus: flamingX2!.breakdown.attackTotal,
        critThreatMin: flamingX2!.critThreatMin,
        critMultiplier: flamingX2!.critMultiplier,
        damageInstances: toDamageInstances(flamingX2!),
        target: { tokenId: "t1", name: "Ogre", ac: 18, touchAc: 10, flatFootedAc: 18 },
        // d20=20 (threat!), confirm d20=1 (fail!), dmg 1d8=5, flaming 1d6=4
        rng: createSequenceRng([20, 1, 5, 4]),
      });
      expect(unconfirmed.attacks[0]!.hitStatus).toBe("hit");
      expect(unconfirmed.attacks[0]!.damage!.auditLines.some((l) => l.category === "crit-burst")).toBe(false);
    });
  });

  describe("2. Bane weapon property", () => {
    it("grants +2 effective enhancement (attack, damage, DR tier) and +2d6 untyped non-multiplied damage when matching", () => {
      const actor = makeFighter();
      const baneSword = makeWeapon({
        id: "w-bane",
        name: "+1 Bane (Evil Outsider) Longsword",
        enh: 1,
        specialQualities: ["bane:evil outsider"],
      });

      const [matched] = buildUnifiedStrikes(actor, [baneSword], {
        options: ["target:type:outsider", "target:subtype:evil"],
        includeUnarmed: false,
        includeManeuvers: false,
      });

      // BAB 11 + STR 4 + (+1 + Bane +2 = +3) = +18 / +13 / +8
      expect(matched!.iterativeBonuses).toEqual([18, 13, 8]);
      // Damage flat = STR 4 + (+3 enh) = +7
      expect(matched!.breakdown.damageTotal).toBe(7);
      // Effective enh 3 bypasses DR/coldIron and DR/silver!
      expect(matched!.weaponBypassSpec!.enh).toBe(3);
      expect(matched!.drBypassTraits).toContain("coldIron");
      expect(matched!.drBypassTraits).toContain("alchemicalSilver");
      expect(matched!.damageParts.find((p) => p.label === "Bane")).toMatchObject({
        dice: "2d6",
        damageTypes: ["untyped"],
        multiplyOnCrit: false,
      });

      // Verify DR 10/coldIron is bypassed & Bane 2d6 is NOT multiplied on crit
      const critRes = resolveDamagePipeline({
        instances: toDamageInstances(matched!),
        enhancementBonus: matched!.weaponBypassSpec!.enh,
        traits: matched!.drBypassTraits,
        isCritical: true,
        critMultiplier: 2,
        targetDefense: {
          dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["coldIron"], sourceLabel: "DR 10/cold iron" }],
        },
        rng: createSequenceRng([5, 5, 6, 4]), // base 5, crit 5, bane 6+4=10
      });
      expect(critRes.defenseAudit.drBypassed).toBe(true);
      expect(critRes.auditLines.filter((l) => l.label.startsWith("Bane"))).toHaveLength(1);
      expect(critRes.auditLines.find((l) => l.label === "Bane")!.finalAmount).toBe(10);
    });

    it("also activates via target:bane-matched and baneMatched: true, and fails closed on non-match or omitted target", () => {
      const actor = makeFighter();
      const baneSword = makeWeapon({
        id: "w-bane",
        name: "+1 Bane (Evil Outsider) Longsword",
        enh: 1,
        specialQualities: ["bane:evil outsider"],
      });

      // Non-matching subtype (good outsider vs evil outsider) -> +1 enh, 0 extra dice!
      const [goodOutsider] = buildUnifiedStrikes(actor, [baneSword], {
        options: ["target:type:outsider", "target:subtype:good"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(goodOutsider!.iterativeBonuses).toEqual([16, 11, 6]);
      expect(goodOutsider!.breakdown.damageTotal).toBe(5);
      expect(goodOutsider!.weaponBypassSpec!.enh).toBe(1);
      expect(goodOutsider!.drBypassTraits).not.toContain("coldIron");
      expect(goodOutsider!.damageParts.some((p) => p.label === "Bane")).toBe(false);

      // Omitted target context -> fail closed!
      const [untargeted] = buildUnifiedStrikes(actor, [baneSword], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(untargeted!.iterativeBonuses).toEqual([16, 11, 6]);
      expect(untargeted!.weaponBypassSpec!.enh).toBe(1);
      expect(untargeted!.damageParts.some((p) => p.label === "Bane")).toBe(false);

      // Explicit target:bane-matched -> active!
      const [genericMatch] = buildUnifiedStrikes(actor, [baneSword], {
        options: ["target:bane-matched"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(genericMatch!.weaponBypassSpec!.enh).toBe(3);
      expect(genericMatch!.damageParts.some((p) => p.label === "Bane")).toBe(true);

      // Explicit baneMatched: false overrides target:bane-matched
      const [forcedOff] = buildUnifiedStrikes(
        actor,
        [{ ...baneSword, baneMatched: false }],
        {
          options: ["target:bane-matched"],
          includeUnarmed: false,
          includeManeuvers: false,
        },
      );
      expect(forcedOff!.weaponBypassSpec!.enh).toBe(1);
      expect(forcedOff!.damageParts.some((p) => p.label === "Bane")).toBe(false);

      // Explicit baneMatched: true activates even without roll option
      const [forcedOn] = buildUnifiedStrikes(
        actor,
        [{ ...baneSword, baneMatched: true }],
        { includeUnarmed: false, includeManeuvers: false },
      );
      expect(forcedOn!.weaponBypassSpec!.enh).toBe(3);
      expect(forcedOn!.damageParts.some((p) => p.label === "Bane")).toBe(true);
    });
  });

  describe("3. Furious weapon property", () => {
    it("grants +2 effective enhancement (attack, damage, DR tier) while raging and +0 when not raging", () => {
      const actor = makeFighter();
      const furiousBlade = makeWeapon({
        id: "w-furious",
        name: "+1 Furious Greatsword",
        weaponSubtype: "2h",
        held: "2h",
        damageDice: "2d6",
        enh: 1,
        specialQualities: ["furious"],
      });

      const [ragingStrike] = buildUnifiedStrikes(actor, [furiousBlade], {
        options: ["self:mode:rage"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // BAB 11 + STR 4 + (+1 + Furious +2 = +3) = +18
      expect(ragingStrike!.iterativeBonuses).toEqual([18, 13, 8]);
      // 2H STR (1.5x 4 = 6) + 3 enh = 9
      expect(ragingStrike!.breakdown.damageTotal).toBe(9);
      expect(ragingStrike!.weaponBypassSpec!.enh).toBe(3);
      expect(ragingStrike!.drBypassTraits).toContain("coldIron");
      expect(ragingStrike!.drBypassTraits).toContain("alchemicalSilver");

      const drBypassed = resolveDamagePipeline({
        instances: toDamageInstances(ragingStrike!),
        enhancementBonus: ragingStrike!.weaponBypassSpec!.enh,
        traits: ragingStrike!.drBypassTraits,
        targetDefense: {
          dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["coldIron"], sourceLabel: "DR 10/cold iron" }],
        },
        rng: createSequenceRng([3, 4]), // 7 + 9 = 16
      });
      expect(drBypassed.defenseAudit.drBypassed).toBe(true);
      expect(drBypassed.finalHpDamage).toBe(16);

      // Not raging -> +1 enh, DR 10/coldIron applies!
      const [calmStrike] = buildUnifiedStrikes(actor, [furiousBlade], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(calmStrike!.iterativeBonuses).toEqual([16, 11, 6]);
      expect(calmStrike!.breakdown.damageTotal).toBe(7);
      expect(calmStrike!.weaponBypassSpec!.enh).toBe(1);
      expect(calmStrike!.drBypassTraits).not.toContain("coldIron");

      const drBlocked = resolveDamagePipeline({
        instances: toDamageInstances(calmStrike!),
        enhancementBonus: calmStrike!.weaponBypassSpec!.enh,
        traits: calmStrike!.drBypassTraits,
        targetDefense: {
          dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["coldIron"], sourceLabel: "DR 10/cold iron" }],
        },
        rng: createSequenceRng([3, 4]), // 7 + 7 = 14 - 10 = 4
      });
      expect(drBlocked.defenseAudit.drBypassed).toBe(false);
      expect(drBlocked.finalHpDamage).toBe(4);
    });
  });

  describe("4. Agile weapon property", () => {
    it("uses Dex on light/finesse weapons (0.5x off-hand, never 1.5x 2H) and rejects heavy 2H Greatswords", () => {
      const dexFighter = makeFighter({
        abilityMods: { str: 1, dex: 5, con: 2, int: 0, wis: 1, cha: 0 },
      });

      const agileRapier = makeWeapon({
        id: "w-rapier",
        name: "+1 Agile Rapier",
        weaponSubtype: "1h",
        held: "1h",
        damageDice: "1d6",
        damageTypes: ["piercing"],
        baseTypes: ["rapier"],
        specialQualities: ["agile"],
      });
      const agileRapier2H = makeWeapon({
        id: "w-rapier-2h",
        name: "+1 Agile Rapier (2H)",
        weaponSubtype: "1h",
        held: "2h",
        damageDice: "1d6",
        damageTypes: ["piercing"],
        baseTypes: ["rapier"],
        specialQualities: ["agile"],
      });
      const agileDaggerOH = makeWeapon({
        id: "w-dagger-oh",
        name: "+1 Agile Dagger",
        weaponSubtype: "light",
        held: "offhand",
        damageDice: "1d4",
        damageTypes: ["piercing"],
        specialQualities: ["agile"],
      });
      const agileGreatsword = makeWeapon({
        id: "w-gs",
        name: "+1 Agile Greatsword",
        weaponSubtype: "2h",
        held: "2h",
        damageDice: "2d6",
        damageTypes: ["slashing"],
        baseTypes: ["greatsword"],
        specialQualities: ["agile"],
      });

      const strikes = buildUnifiedStrikes(
        dexFighter,
        [agileRapier, agileRapier2H, agileDaggerOH, agileGreatsword],
        { weaponFinesse: true, twoWeaponFighting: true, includeUnarmed: false, includeManeuvers: false },
      );
      const byId = new Map(strikes.map((s) => [s.sourceItemId, s]));

      // Rapier 1H: Dex 5 + enh 1 = 6
      expect(byId.get("w-rapier")!.breakdown.damageTotal).toBe(6);
      // Rapier 2H: STILL 1.0x Dex 5 + enh 1 = 6 (NEVER 1.5x Dex = 7!)
      expect(byId.get("w-rapier-2h")!.breakdown.damageTotal).toBe(6);
      // Dagger off-hand: 0.5x Dex (floor(5 * 0.5) = 2) + enh 1 = 3
      expect(byId.get("w-dagger-oh")!.breakdown.damageTotal).toBe(3);
      // Greatsword (heavy 2H, non-finesse): REJECTED -> stays 1.5x Str (floor(1 * 1.5) = 1) + enh 1 = 2!
      expect(byId.get("w-gs")!.breakdown.damageTotal).toBe(2);
    });
  });

  describe("5. Alchemical Silver damage penalty vs Mithral & Bludgeoning", () => {
    it("applies -1 penalty to slashing/piercing Alchemical Silver (min 1 dmg), 0 to bludgeoning, and 0 to Mithral", () => {
      const neutralActor = makeFighter({
        abilityMods: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
      });

      const silverLongsword = makeWeapon({
        id: "w-silver-ls",
        name: "Alchemical Silver Longsword",
        enh: 0,
        masterwork: true,
        material: "alchemicalSilver",
        damageTypes: ["slashing"],
      });
      const silverWarhammer = makeWeapon({
        id: "w-silver-wh",
        name: "Alchemical Silver Warhammer",
        enh: 0,
        masterwork: true,
        material: "alchemicalSilver",
        damageTypes: ["bludgeoning"],
      });
      const mithralLongsword = makeWeapon({
        id: "w-mithral-ls",
        name: "Mithral Longsword",
        enh: 0,
        masterwork: true,
        material: "mithral",
        damageTypes: ["slashing"],
      });
      const mithralAddonSword = makeWeapon({
        id: "w-mithral-addon",
        name: "Mithral Silvered Longsword",
        enh: 0,
        masterwork: true,
        material: { normal: "mithral", addon: ["silver"] },
        damageTypes: ["slashing"],
      });

      const strikes = buildUnifiedStrikes(
        neutralActor,
        [silverLongsword, silverWarhammer, mithralLongsword, mithralAddonSword],
        { includeUnarmed: false, includeManeuvers: false },
      );
      const byId = new Map(strikes.map((s) => [s.sourceItemId, s]));

      const sls = byId.get("w-silver-ls")!;
      expect(sls.breakdown.damageTotal).toBe(-1);
      expect(sls.drBypassTraits).toContain("alchemicalSilver");
      expect(sls.breakdown.damageModifiers.find((m) => m.sourceTag === "material:alchemical-silver")?.bonusType).toBe("penalty");

      // Minimum 1 damage per CRB when roll (1) + penalty (-1) = 0!
      const minDmg = resolveDamagePipeline({
        instances: toDamageInstances(sls),
        traits: sls.drBypassTraits,
        targetDefense: {
          dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["alchemicalSilver"], sourceLabel: "DR 10/silver" }],
        },
        rng: createSequenceRng([1]),
      });
      expect(minDmg.defenseAudit.drBypassed).toBe(true);
      expect(minDmg.finalHpDamage).toBe(1);

      const swh = byId.get("w-silver-wh")!;
      expect(swh.breakdown.damageTotal).toBe(0);
      expect(swh.drBypassTraits).toContain("alchemicalSilver");

      const mls = byId.get("w-mithral-ls")!;
      expect(mls.breakdown.damageTotal).toBe(0);
      expect(mls.drBypassTraits).toContain("alchemicalSilver");

      const madd = byId.get("w-mithral-addon")!;
      expect(madd.breakdown.damageTotal).toBe(0);
      expect(madd.drBypassTraits).toContain("alchemicalSilver");
    });

    it("applies Alchemical Silver -1 penalty from silver arrows, never from a silver bow firing normal arrows", () => {
      const actor = makeFighter({
        abilityMods: { str: 0, dex: 2, con: 0, int: 0, wis: 0, cha: 0 },
      });
      const silverBowNormalAmmo = makeWeapon({
        id: "w-silver-bow",
        name: "Alchemical Silver Longbow",
        weaponSubtype: "ranged",
        held: "ranged",
        enh: 0,
        material: "alchemicalSilver",
        damageTypes: ["piercing"],
        ammo: { name: "Normal Arrows", remaining: 20 },
      });
      const normalBowSilverAmmo = makeWeapon({
        id: "w-normal-bow-silver-ammo",
        name: "Longbow",
        weaponSubtype: "ranged",
        held: "ranged",
        enh: 0,
        damageTypes: ["piercing"],
        ammo: { name: "Silver Arrows", remaining: 20, material: "alchemicalSilver" },
      });

      const strikes = buildUnifiedStrikes(actor, [silverBowNormalAmmo, normalBowSilverAmmo], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(strikes.find((s) => s.sourceItemId === "w-silver-bow")!.breakdown.damageTotal).toBe(0);
      expect(strikes.find((s) => s.sourceItemId === "w-normal-bow-silver-ammo")!.breakdown.damageTotal).toBe(-1);
    });
  });

  describe("6. Adamantine hardness ignore", () => {
    it("surfaces ignoresHardnessBelow: 20 for melee Adamantine and loaded Adamantine ammo, never for Adamantine launcher with normal ammo", () => {
      const actor = makeFighter();
      const adamGreatsword = makeWeapon({
        id: "w-adam-gs",
        name: "Adamantine Greatsword",
        weaponSubtype: "2h",
        held: "2h",
        damageDice: "2d6",
        enh: 0,
        masterwork: true,
        material: "adamantine",
      });
      const adamBowNormalArrows = makeWeapon({
        id: "w-adam-bow",
        name: "Adamantine Longbow",
        weaponSubtype: "ranged",
        held: "ranged",
        damageTypes: ["piercing"],
        enh: 0,
        masterwork: true,
        material: "adamantine",
        ammo: { name: "Arrows", remaining: 20 },
      });
      const normalBowAdamArrows = makeWeapon({
        id: "w-bow-adam-arrows",
        name: "Longbow (Adamantine Arrows)",
        weaponSubtype: "ranged",
        held: "ranged",
        damageTypes: ["piercing"],
        enh: 0,
        masterwork: true,
        ammo: { name: "Adamantine Arrows", remaining: 20, material: "adamantine" },
      });

      const strikes = buildUnifiedStrikes(
        actor,
        [adamGreatsword, adamBowNormalArrows, normalBowAdamArrows],
        { includeUnarmed: false, includeManeuvers: false },
      );
      const byId = new Map(strikes.map((s) => [s.sourceItemId, s]));

      const gs = byId.get("w-adam-gs")!;
      expect(gs.isActualAdamantine).toBe(true);
      expect(gs.weaponBypassSpec!.ignoresHardnessBelow).toBe(20);
      expect(gs.drBypassTraits).toContain("adamantine");

      const gsVsHardness = resolveDamagePipeline({
        instances: toDamageInstances(gs),
        traits: gs.drBypassTraits,
        isActualAdamantine: gs.isActualAdamantine,
        targetDefense: { hardness: 10 },
        rng: createSequenceRng([5, 5]), // 10 + 6 = 16
      });
      expect(gsVsHardness.defenseAudit.hardnessBypassedByAdamantine).toBe(true);
      expect(gsVsHardness.finalHpDamage).toBe(16);

      const adamBow = byId.get("w-adam-bow")!;
      expect(adamBow.isActualAdamantine).toBe(false);
      expect(adamBow.weaponBypassSpec!.ignoresHardnessBelow).toBeUndefined();
      expect(adamBow.drBypassTraits).not.toContain("adamantine");

      const bowVsHardness = resolveDamagePipeline({
        instances: toDamageInstances(adamBow),
        traits: adamBow.drBypassTraits,
        isActualAdamantine: adamBow.isActualAdamantine,
        targetDefense: { hardness: 10 },
        rng: createSequenceRng([10]), // wait, 1d8 clamped to 8 -> 8 - 10 = 0
      });
      expect(bowVsHardness.defenseAudit.hardnessBypassedByAdamantine).toBe(false);
      expect(bowVsHardness.finalHpDamage).toBe(0);

      const bowAdamAmmo = byId.get("w-bow-adam-arrows")!;
      expect(bowAdamAmmo.isActualAdamantine).toBe(true);
      expect(bowAdamAmmo.weaponBypassSpec!.ignoresHardnessBelow).toBe(20);
      expect(bowAdamAmmo.drBypassTraits).toContain("adamantine");

      const ammoVsDr = resolveDamagePipeline({
        instances: [{ label: "Arrow", fixedAmount: 15, damageType: "piercing", category: "weapon-base" }],
        traits: bowAdamAmmo.drBypassTraits,
        isActualAdamantine: bowAdamAmmo.isActualAdamantine,
        targetDefense: {
          dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], sourceLabel: "DR 10/adamantine" }],
          hardness: 10,
        },
      });
      expect(ammoVsDr.defenseAudit.drBypassed).toBe(true);
      expect(ammoVsDr.defenseAudit.hardnessBypassedByAdamantine).toBe(true);
      expect(ammoVsDr.finalHpDamage).toBe(15);
    });
  });

  describe("7. Vicious, Merciful, Menacing, Speed, and Brilliant Energy", () => {
    it("emits Vicious +2d6 untyped damage and selfBacklashFormula 1d6", () => {
      const [vicious] = buildUnifiedStrikes(
        makeFighter(),
        [makeWeapon({ id: "w-vicious", name: "+1 Vicious Longsword", specialQualities: ["vicious"] })],
        { includeUnarmed: false, includeManeuvers: false },
      );
      expect(vicious!.selfBacklashFormula).toBe("1d6");
      expect(vicious!.damageParts.find((p) => p.label === "Vicious")).toMatchObject({
        dice: "2d6",
        damageTypes: ["untyped"],
        multiplyOnCrit: false,
      });

      const res = resolveDamagePipeline({
        instances: toDamageInstances(vicious!),
        isCritical: true,
        critMultiplier: 2,
        rng: createSequenceRng([4, 4, 5, 6]), // base 4, crit 4, vicious 5+6=11 (not multiplied)
      });
      expect(res.auditLines.filter((l) => l.label.startsWith("Vicious"))).toHaveLength(1);
      expect(res.auditLines.find((l) => l.label === "Vicious")!.finalAmount).toBe(11);
    });

    it("toggles Merciful +1d6 nonlethal damage and nonlethal flags cleanly", () => {
      const actor = makeFighter();
      const mercifulSword = makeWeapon({
        id: "w-merciful",
        name: "+1 Merciful Longsword",
        specialQualities: ["merciful"],
      });

      const [active] = buildUnifiedStrikes(actor, [mercifulSword], {
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(active!.nonlethal).toBe(true);
      expect(active!.traits).toContain("nonlethal");
      expect(active!.damageParts[0]!.nonlethal).toBe(true);
      expect(active!.damageParts.find((p) => p.label === "Merciful")).toMatchObject({
        dice: "1d6",
        damageTypes: ["nonlethal"],
        multiplyOnCrit: false,
        nonlethal: true,
      });
      expect(active!.damageSummary).toContain("1d6 NL");

      const [suppressedByProp] = buildUnifiedStrikes(
        actor,
        [{ ...mercifulSword, mercifulActive: false }],
        { includeUnarmed: false, includeManeuvers: false },
      );
      expect(suppressedByProp!.nonlethal).toBeUndefined();
      expect(suppressedByProp!.traits).not.toContain("nonlethal");
      expect(suppressedByProp!.damageParts.some((p) => p.label === "Merciful")).toBe(false);

      const [suppressedByOpt] = buildUnifiedStrikes(actor, [mercifulSword], {
        options: ["weapon:merciful:off"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(suppressedByOpt!.nonlethal).toBeUndefined();
      expect(suppressedByOpt!.damageParts.some((p) => p.label === "Merciful")).toBe(false);
    });

    it("grants Menacing +2 extra flanking attack bonus (+4 total) only when flanking", () => {
      const actor = makeFighter();
      const menacingBlade = makeWeapon({
        id: "w-menacing",
        name: "+1 Menacing Longsword",
        specialQualities: ["menacing"],
      });

      const [notFlanking] = buildUnifiedStrikes(actor, [menacingBlade], {
        flanking: false,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // BAB 11 + STR 4 + enh 1 = +16
      expect(notFlanking!.iterativeBonuses).toEqual([16, 11, 6]);

      const [flanking] = buildUnifiedStrikes(actor, [menacingBlade], {
        flanking: true,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // +16 + 2 Flanking + 2 Menacing = +20 (+4 total flanking!)
      expect(flanking!.iterativeBonuses).toEqual([20, 15, 10]);
      expect(flanking!.breakdown.attackModifiers.filter((m) => m.sourceTag === "weapon:menacing")).toHaveLength(1);
    });

    it("grants Speed +1 full-BAB attack alone and does NOT stack with Haste", () => {
      const actor = makeFighter();
      const speedSword = makeWeapon({
        id: "w-speed",
        name: "+1 Longsword of Speed",
        specialQualities: ["speed"],
      });

      const [speedOnly] = buildUnifiedStrikes(actor, [speedSword], {
        haste: false,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(speedOnly!.hasSpeedWeapon).toBe(true);
      // 3 BAB iteratives + 1 Speed = 4 attacks (NO +1 Haste attack bonus!)
      expect(speedOnly!.attacks).toHaveLength(4);
      expect(speedOnly!.iterativeBonuses).toEqual([16, 16, 11, 6]);
      expect(speedOnly!.attacks[1]).toMatchObject({ kind: "haste", tag: "Speed" });

      const [speedAndHaste] = buildUnifiedStrikes(actor, [speedSword], {
        haste: true,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      // STILL 4 attacks (NEVER 5!), now with Haste +1 attack bonus (+17)!
      expect(speedAndHaste!.attacks).toHaveLength(4);
      expect(speedAndHaste!.iterativeBonuses).toEqual([17, 17, 12, 7]);
      expect(speedAndHaste!.attacks[1]).toMatchObject({ kind: "haste", tag: "Haste" });
    });

    it("surfaces Brilliant Energy ignoresArmorAndShieldAC and cannotHarmConstructsOrUndead metadata", () => {
      const [brilliant] = buildUnifiedStrikes(
        makeFighter(),
        [makeWeapon({ id: "w-be", name: "+1 Brilliant Energy Longsword", specialQualities: ["brilliantEnergy"] })],
        { includeUnarmed: false, includeManeuvers: false },
      );
      expect(brilliant!.ignoresArmorAndShieldAC).toBe(true);
      expect(brilliant!.cannotHarmConstructsOrUndead).toBe(true);
      expect(brilliant!.weaponBypassSpec!.ignoresArmorAndShieldAC).toBe(true);
      expect(brilliant!.weaponBypassSpec!.cannotHarmConstructsOrUndead).toBe(true);
      expect(brilliant!.traits).toContain("brilliant-energy");
    });
  });

  describe("8. Round-1 Audit Regressions (SE-01 through SE-04)", () => {
    it("SE-01: ranged Bane/Furious never stacks on top of ammo enhancement and keeps weaponBypassSpec.enh in sync", () => {
      const actor = makeFighter({ abilityMods: { str: 0, dex: 2, con: 0, int: 0, wis: 0, cha: 0 } });
      const baneBowPlus3Ammo = makeWeapon({
        id: "w-bane-bow-p3",
        name: "+1 Bane (Undead) Longbow",
        weaponSubtype: "ranged",
        held: "ranged",
        damageTypes: ["piercing"],
        enh: 1,
        specialQualities: ["bane:undead"],
        ammo: { name: "+3 Arrows", remaining: 20, enh: 3 },
      });
      const baneBowPlus4Ammo = makeWeapon({
        id: "w-bane-bow-p4",
        name: "+1 Bane (Undead) Longbow (with +4 Arrows)",
        weaponSubtype: "ranged",
        held: "ranged",
        damageTypes: ["piercing"],
        enh: 1,
        specialQualities: ["bane:undead"],
        ammo: { name: "+4 Arrows", remaining: 20, enh: 4 },
      });

      const [matched3, matched4] = buildUnifiedStrikes(actor, [baneBowPlus3Ammo, baneBowPlus4Ammo], {
        options: ["target:type:undead"],
        includeUnarmed: false,
        includeManeuvers: false,
      });

      // max(1 + 2 Bane, 3 ammo) = +3 (NEVER 5!)
      // BAB 11 + DEX 2 + 3 enh = +16
      expect(matched3!.iterativeBonuses).toEqual([16, 11, 6]);
      expect(matched3!.breakdown.damageTotal).toBe(3);
      expect(matched3!.weaponBypassSpec!.enh).toBe(3);
      expect(matched3!.weaponBypassSpec!.bakedAttackEnh).toBe(3);
      expect(matched3!.weaponBypassSpec!.bakedDamageEnh).toBe(3);
      expect(matched3!.damageParts.some((p) => p.label === "Bane")).toBe(true);

      // max(1 + 2 Bane, 4 ammo) = +4 (NEVER 6!)
      expect(matched4!.iterativeBonuses).toEqual([17, 12, 7]);
      expect(matched4!.breakdown.damageTotal).toBe(4);
      expect(matched4!.weaponBypassSpec!.enh).toBe(3); // launcher-only enh = 1 + 2 Bane
      expect(matched4!.drBypassTraits).toContain("adamantine"); // from +4 arrow enhancement tier
    });

    it("SE-02: unloaded Adamantine/Alchemical Silver projectile launchers never leak material bypass, hardness ignore, or -1 penalty (thrown weapons still do)", () => {
      const actor = makeFighter({ abilityMods: { str: 2, dex: 2, con: 0, int: 0, wis: 0, cha: 0 } });
      const unloadedAdamBow = makeWeapon({
        id: "w-unloaded-adam-bow",
        name: "Adamantine Longbow",
        weaponSubtype: "ranged",
        held: "ranged",
        damageTypes: ["piercing"],
        enh: 0,
        masterwork: true,
        material: "adamantine",
        ammo: null,
      });
      const unloadedSilverBow = makeWeapon({
        id: "w-unloaded-silver-bow",
        name: "Alchemical Silver Longbow",
        weaponSubtype: "ranged",
        held: "ranged",
        damageTypes: ["piercing"],
        enh: 0,
        masterwork: true,
        material: "alchemicalSilver",
        ammo: null,
      });
      const thrownAdamDagger = makeWeapon({
        id: "w-thrown-adam-dagger",
        name: "Adamantine Dagger",
        weaponSubtype: "light",
        held: "thrown",
        damageTypes: ["piercing"],
        enh: 0,
        masterwork: true,
        material: "adamantine",
        properties: ["thr"],
        ammo: null,
      });

      const strikes = buildUnifiedStrikes(
        actor,
        [unloadedAdamBow, unloadedSilverBow, thrownAdamDagger],
        { includeUnarmed: false, includeManeuvers: false },
      );
      const byId = new Map(strikes.map((s) => [s.sourceItemId, s]));

      const adamBow = byId.get("w-unloaded-adam-bow")!;
      expect(adamBow.isActualAdamantine).toBe(false);
      expect(adamBow.weaponBypassSpec!.isProjectileLauncher).toBe(true);
      expect(adamBow.weaponBypassSpec!.ignoresHardnessBelow).toBeUndefined();
      expect(adamBow.drBypassTraits).not.toContain("adamantine");

      const silverBow = byId.get("w-unloaded-silver-bow")!;
      expect(silverBow.breakdown.damageTotal).toBe(0); // NO -1 silver penalty from unloaded bow!

      const thrownDagger = byId.get("w-thrown-adam-dagger")!;
      expect(thrownDagger.isActualAdamantine).toBe(true);
      expect(thrownDagger.weaponBypassSpec!.isProjectileLauncher).toBeUndefined();
      expect(thrownDagger.weaponBypassSpec!.ignoresHardnessBelow).toBe(20);
      expect(thrownDagger.drBypassTraits).toContain("adamantine");
    });

    it("SE-03: Bane parses nested parens and keeps multi-word creature types indivisible (no false match on monstrous-humanoid or magical-beast)", () => {
      const actor = makeFighter();
      const goblinBane = makeWeapon({
        id: "w-goblin-bane",
        name: "+1 Bane (Humanoid (Goblinoid)) Longsword",
        enh: 1,
        specialQualities: ["Bane (Humanoid (Goblinoid))"],
      });
      const humanoidBane = makeWeapon({
        id: "w-humanoid-bane",
        name: "+1 Bane (Humanoid) Longsword",
        enh: 1,
        specialQualities: ["bane:humanoid"],
      });
      const beastBane = makeWeapon({
        id: "w-beast-bane",
        name: "+1 Bane (Beast) Longsword",
        enh: 1,
        specialQualities: ["bane:beast"],
      });
      const monstrousBane = makeWeapon({
        id: "w-monstrous-bane",
        name: "+1 Bane (Monstrous Humanoid) Longsword",
        enh: 1,
        specialQualities: ["Bane (Monstrous Humanoid)"],
      });

      // Target: Goblinoid Humanoid -> matches nested-paren Bane (Humanoid (Goblinoid)) and Bane (Humanoid)
      const goblinStrikes = buildUnifiedStrikes(actor, [goblinBane, humanoidBane], {
        options: ["  target:type:humanoid  ", "  target:subtype:goblinoid  "],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(goblinStrikes[0]!.weaponBypassSpec!.enh).toBe(3);
      expect(goblinStrikes[0]!.damageParts.some((p) => p.label === "Bane")).toBe(true);
      expect(goblinStrikes[1]!.weaponBypassSpec!.enh).toBe(3);

      // Target: Minotaur (monstrous-humanoid) -> MUST NOT match bare Humanoid or Humanoid (Goblinoid), MUST match Monstrous Humanoid
      const minotaurStrikes = buildUnifiedStrikes(actor, [goblinBane, humanoidBane, monstrousBane], {
        options: ["target:type:monstrous-humanoid", "target:subtype:goblinoid"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(minotaurStrikes[0]!.weaponBypassSpec!.enh).toBe(1);
      expect(minotaurStrikes[0]!.damageParts.some((p) => p.label === "Bane")).toBe(false);
      expect(minotaurStrikes[1]!.weaponBypassSpec!.enh).toBe(1);
      expect(minotaurStrikes[1]!.damageParts.some((p) => p.label === "Bane")).toBe(false);
      expect(minotaurStrikes[2]!.weaponBypassSpec!.enh).toBe(3);

      // Target: Magical Beast -> MUST NOT match bare Bane (Beast)
      const [beastStrike] = buildUnifiedStrikes(actor, [beastBane], {
        options: ["target:type:magical-beast"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(beastStrike!.weaponBypassSpec!.enh).toBe(1);
      expect(beastStrike!.damageParts.some((p) => p.label === "Bane")).toBe(false);
    });

    it("SE-04: Furious activates on Bloodrager bloodrage without leaking self:mode:rage, and off-hand Speed grants +1 when main-hand is non-Speed and not Hasted", () => {
      const actor = makeFighter();
      const furiousBlade = makeWeapon({
        id: "w-furious-br",
        name: "+1 Furious Longsword",
        enh: 1,
        specialQualities: ["furious"],
        rules: [
          {
            key: "FlatModifier",
            selector: "melee-damage",
            value: 5,
            bonusType: "untyped",
            predicate: ["self:mode:rage"],
            label: "Barbarian Rage Only Check",
          },
        ],
      });
      const [bloodrageStrike] = buildUnifiedStrikes(actor, [furiousBlade], {
        options: ["self:mode:bloodrage"],
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(bloodrageStrike!.weaponBypassSpec!.enh).toBe(3);
      expect(bloodrageStrike!.drBypassTraits).toContain("coldIron");
      // Barbarian-only self:mode:rage rule MUST NOT fire from self:mode:bloodrage alone!
      expect(bloodrageStrike!.breakdown.damageTotal).toBe(7); // STR 4 + (+1 + Furious +2)

      // Off-hand Speed weapon with non-Speed main-hand (no Haste) -> off-hand gets +1 Speed attack!
      const mainNormal = makeWeapon({ id: "w-main-normal", name: "+1 Longsword", held: "1h" });
      const offSpeed = makeWeapon({
        id: "w-off-speed",
        name: "+1 Short Sword of Speed",
        weaponSubtype: "light",
        held: "offhand",
        specialQualities: ["speed"],
      });
      const twfNoHaste = buildUnifiedStrikes(actor, [mainNormal, offSpeed], {
        twoWeaponFighting: true,
        haste: false,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      const main1 = twfNoHaste.find((s) => s.sourceItemId === "w-main-normal")!;
      const off1 = twfNoHaste.find((s) => s.sourceItemId === "w-off-speed")!;
      expect(main1.attacks.some((a) => a.kind === "haste")).toBe(false);
      expect(off1.attacks.filter((a) => a.kind === "haste")).toHaveLength(1);
      expect(off1.attacks.find((a) => a.kind === "haste")!.tag).toBe("Speed");

      // With Haste -> main gets Haste, off-hand Speed does NOT add a 2nd extra attack!
      const twfHaste = buildUnifiedStrikes(actor, [mainNormal, offSpeed], {
        twoWeaponFighting: true,
        haste: true,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(twfHaste.find((s) => s.sourceItemId === "w-main-normal")!.attacks.filter((a) => a.kind === "haste")).toHaveLength(1);
      expect(twfHaste.find((s) => s.sourceItemId === "w-off-speed")!.attacks.some((a) => a.kind === "haste")).toBe(false);

      // With main-hand Speed + off-hand Speed (no Haste) -> main gets Speed, off-hand does NOT stack a 2nd!
      const mainSpeed = makeWeapon({ id: "w-main-speed", name: "+1 Longsword of Speed", held: "1h", specialQualities: ["speed"] });
      const twfDoubleSpeed = buildUnifiedStrikes(actor, [mainSpeed, offSpeed], {
        twoWeaponFighting: true,
        haste: false,
        includeUnarmed: false,
        includeManeuvers: false,
      });
      expect(twfDoubleSpeed.find((s) => s.sourceItemId === "w-main-speed")!.attacks.filter((a) => a.kind === "haste")).toHaveLength(1);
      expect(twfDoubleSpeed.find((s) => s.sourceItemId === "w-off-speed")!.attacks.some((a) => a.kind === "haste")).toBe(false);
    });
  });
});
