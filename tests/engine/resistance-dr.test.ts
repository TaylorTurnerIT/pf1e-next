import { describe, expect, it } from "vitest";

import {
  ResistanceDRResolver,
  computeEffectiveBypassTraits,
  isDRBypassed,
  resolveDamage,
  resolveSaveDamageMultiplier,
} from "../../module/engine/index";

describe("ResistanceDRResolver — PF1e Damage, DR, Hardness, ER, Immunity, Vulnerability & Saves", () => {
  it("fixes RE-008: distinguishes DR/X and Y conjunction from DR/X or Y disjunction", () => {
    const pitFiendDr = {
      value: 15,
      bypassLogic: "and" as const,
      bypassTraits: ["good", "alchemicalSilver"],
      sourceLabel: "DR 15/good and silver",
    };

    // Non-magical silver dagger lacks 'good' -> MUST NOT bypass DR 15/good and silver!
    const silverOnly = resolveDamage(
      {
        parts: [{ amount: 20, damageType: "piercing" }],
        traits: ["alchemicalSilver"],
      },
      { dr: [pitFiendDr] },
    );
    expect(silverOnly.drBypassed).toBe(false);
    expect(silverOnly.drApplied).toBe(15);
    expect(silverOnly.finalHpDamage).toBe(5);

    // +3 silver weapon has magic/coldIron/silver, STILL lacks 'good' -> blocked!
    const plus3Silver = resolveDamage(
      {
        parts: [{ amount: 20, damageType: "piercing" }],
        enhancementBonus: 3,
      },
      { dr: [pitFiendDr] },
    );
    expect(plus3Silver.drBypassed).toBe(false);
    expect(plus3Silver.drApplied).toBe(15);
    expect(plus3Silver.finalHpDamage).toBe(5);

    // +5 weapon penetrates magic, coldIron, silver, adamantine, AND alignment -> bypasses!
    const plus5Weapon = resolveDamage(
      {
        parts: [{ amount: 20, damageType: "piercing" }],
        enhancementBonus: 5,
      },
      { dr: [pitFiendDr] },
    );
    expect(plus5Weapon.drBypassed).toBe(true);
    expect(plus5Weapon.drApplied).toBe(0);
    expect(plus5Weapon.finalHpDamage).toBe(20);

    // Disjunction DR 10/cold iron or good: cold iron alone DOES bypass!
    const feyDr = {
      value: 10,
      bypassLogic: "or" as const,
      bypassTraits: ["coldIron", "good"],
      sourceLabel: "DR 10/cold iron or good",
    };
    expect(isDRBypassed(feyDr, new Set(["coldIron"]))).toBe(true);
    expect(isDRBypassed(feyDr, new Set(["magic"]))).toBe(false);
  });

  it("enforces exact PF1e weapon enhancement DR bypass thresholds (+1/+3/+4/+5) and natural-attack DR/magic fix", () => {
    const t1 = computeEffectiveBypassTraits({ parts: [], enhancementBonus: 1 });
    expect(t1.has("magic")).toBe(true);
    expect(t1.has("coldIron")).toBe(false);

    const t3 = computeEffectiveBypassTraits({ parts: [], enhancementBonus: 3 });
    expect(t3.has("coldIron")).toBe(true);
    expect(t3.has("alchemicalSilver")).toBe(true);
    expect(t3.has("adamantine")).toBe(false);

    const t4 = computeEffectiveBypassTraits({ parts: [], enhancementBonus: 4 });
    expect(t4.has("adamantine")).toBe(true);
    expect(t4.has("good")).toBe(false);

    const t5 = computeEffectiveBypassTraits({ parts: [], enhancementBonus: 5 });
    expect(t5.has("good")).toBe(true);
    expect(t5.has("evil")).toBe(true);
    expect(t5.has("lawful")).toBe(true);
    expect(t5.has("chaotic")).toBe(true);

    // RE-008 natural-attack DR/magic fix (plain string traits, no broken t.id check)
    const monsterClaw = resolveDamage(
      {
        parts: [{ amount: 14, damageType: "slashing" }],
        isNaturalAttack: true,
        attackerDrTraits: ["magic"],
      },
      {
        dr: [{ value: 10, bypassLogic: "or", bypassTraits: ["magic"] }],
      },
    );
    expect(monsterClaw.drBypassed).toBe(true);
    expect(monsterClaw.finalHpDamage).toBe(14);
  });

  it("fixes RE-019: Hardness applies to untyped damage and is bypassed ONLY by actual Adamantine < 20", () => {
    // Untyped damage reduced by Hardness 8
    const untypedVsWall = resolveDamage(
      { parts: [{ amount: 15, damageType: "untyped" }] },
      { hardness: 8 },
    );
    expect(untypedVsWall.hardnessApplied).toBe(8);
    expect(untypedVsWall.finalHpDamage).toBe(7);

    // Actual Adamantine weapon ignores Hardness 15 (< 20)
    const adamantineVs15 = resolveDamage(
      { parts: [{ amount: 15, damageType: "slashing" }], isActualAdamantine: true },
      { hardness: 15 },
    );
    expect(adamantineVs15.hardnessBypassedByAdamantine).toBe(true);
    expect(adamantineVs15.hardnessApplied).toBe(0);
    expect(adamantineVs15.finalHpDamage).toBe(15);

    // Actual Adamantine weapon does NOT bypass Hardness 20 (Adamantine wall!)
    const adamantineVs20 = resolveDamage(
      { parts: [{ amount: 25, damageType: "slashing" }], isActualAdamantine: true },
      { hardness: 20 },
    );
    expect(adamantineVs20.hardnessBypassedByAdamantine).toBe(false);
    expect(adamantineVs20.hardnessApplied).toBe(20);
    expect(adamantineVs20.finalHpDamage).toBe(5);

    // +4 steel weapon bypasses DR/adamantine, NOT object Hardness 10!
    const plus4SteelVsHardness = resolveDamage(
      { parts: [{ amount: 15, damageType: "slashing" }], enhancementBonus: 4 },
      { hardness: 10 },
    );
    expect(plus4SteelVsHardness.hardnessBypassedByAdamantine).toBe(false);
    expect(plus4SteelVsHardness.hardnessApplied).toBe(10);
    expect(plus4SteelVsHardness.finalHpDamage).toBe(5);
  });

  it("fixes RE-001 & RE-002: applies Energy Immunity, Resistance, and +50% Vulnerability into finalHpDamage", () => {
    const resolver = new ResistanceDRResolver();

    // Pure fire vulnerability: 20 fire -> +50% -> 30 final HP damage!
    const vulnOnly = resolver.resolve(
      { parts: [{ amount: 20, damageType: "fire" }] },
      { energyVulnerability: ["fire"] },
    );
    expect(vulnOnly.vulnerabilityBonusTotal).toBe(10);
    expect(vulnOnly.finalHpDamage).toBe(30);

    // Energy Resistance 10 + Fire Vulnerability (Bestiary p. 305 / Paizo FAQ):
    // Vulnerability (+50%) applies strictly BEFORE Energy Resistance -> max(0, floor(20 * 1.5) - 10) = 20
    const resistAndVuln = resolver.resolve(
      { parts: [{ amount: 20, damageType: "fire" }] },
      {
        energyResistance: [
          { energyType: "fire", value: 10, sourceLabel: "Resist Energy (Fire)" },
          { energyType: "fire", value: 5, sourceLabel: "Racial Fire Resist" },
        ],
        energyVulnerability: ["fire"],
      },
    );
    expect(resistAndVuln.vulnerabilityBonusTotal).toBe(10);
    expect(resistAndVuln.energyResistedTotal).toBe(10);
    expect(resistAndVuln.finalHpDamage).toBe(20);

    // Energy Immunity supersedes vulnerability -> 0 damage
    const immune = resolver.resolve(
      { parts: [{ amount: 40, damageType: "fire" }] },
      { energyImmunity: ["fire"], energyVulnerability: ["fire"] },
    );
    expect(immune.finalHpDamage).toBe(0);
    expect(immune.vulnerabilityBonusTotal).toBe(0);
  });

  it("handles non-stacking DR (Trap_120), Stoneskin pool depletion, and precision-subject-to-DR", () => {
    // Barbarian DR 2/— + Stoneskin DR 10/adamantine (15 pool) -> max(2, 10) = 10, pool depletes to 5
    const hit1 = resolveDamage(
      {
        parts: [
          { amount: 8, damageType: "slashing", label: "Longsword" },
          { amount: 6, damageType: "slashing", isPrecision: true, label: "Sneak Attack" },
        ],
      },
      {
        dr: [
          { id: "barb", value: 2, bypassLogic: "none", bypassTraits: [], sourceLabel: "Barbarian DR 2/—" },
          { id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 15, sourceLabel: "Stoneskin" },
        ],
      },
    );
    // Physical + precision = 14, reduced once by DR 10 -> 4 damage (CombatRules.lean physicalDamageAfterDR)
    expect(hit1.drApplied).toBe(10);
    expect(hit1.finalHpDamage).toBe(4);
    expect(hit1.poolUpdates).toHaveLength(1);
    expect(hit1.poolUpdates[0]).toMatchObject({
      id: "stoneskin",
      absorbed: 10,
      remainingBefore: 15,
      remainingAfter: 5,
    });

    // Hit 2 with Stoneskin pool at 1 remaining: Barbarian DR 2/— wins over Stoneskin cap 1!
    const hit2 = resolveDamage(
      { parts: [{ amount: 10, damageType: "slashing" }] },
      {
        dr: [
          { id: "barb", value: 2, bypassLogic: "none", bypassTraits: [], sourceLabel: "Barbarian DR 2/—" },
          { id: "stoneskin", value: 10, bypassLogic: "or", bypassTraits: ["adamantine"], poolRemaining: 1, sourceLabel: "Stoneskin" },
        ],
      },
    );
    expect(hit2.drApplied).toBe(2);
    expect(hit2.finalHpDamage).toBe(8);
    expect(hit2.poolUpdates).toHaveLength(0);
  });

  it("resolves Incorporeal 50% halving, force/ghostTouch full damage, and selective Precision/Crit immunity (RE-010)", () => {
    // Non-magical physical vs Incorporeal -> 0
    const nonMag = resolveDamage(
      { parts: [{ amount: 18, damageType: "slashing" }] },
      { incorporeal: true },
    );
    expect(nonMag.finalHpDamage).toBe(0);

    // +1 magic sword (10 base + 10 crit + 7 sneak) vs Incorporeal:
    // crit & sneak stripped, base 10 halved -> 5!
    const magWeapon = resolveDamage(
      {
        enhancementBonus: 1,
        parts: [
          { amount: 10, damageType: "slashing" },
          { amount: 10, damageType: "slashing", isCritBonus: true },
          { amount: 7, damageType: "slashing", isPrecision: true },
        ],
      },
      { incorporeal: true },
    );
    expect(magWeapon.criticalStripped).toBe(10);
    expect(magWeapon.precisionStripped).toBe(7);
    expect(magWeapon.finalHpDamage).toBe(5);

    // Ghost Touch +1 sword vs Incorporeal: full base + crit + precision (27)!
    const ghostTouch = resolveDamage(
      {
        enhancementBonus: 1,
        traits: ["ghostTouch"],
        parts: [
          { amount: 10, damageType: "slashing" },
          { amount: 10, damageType: "slashing", isCritBonus: true },
          { amount: 7, damageType: "slashing", isPrecision: true },
        ],
      },
      { incorporeal: true },
    );
    expect(ghostTouch.finalHpDamage).toBe(27);

    // Force spell vs Incorporeal -> full damage (100%)
    const forceSpell = resolveDamage(
      { parts: [{ amount: 19, damageType: "force" }], isSpellOrSupernatural: true },
      { incorporeal: true },
    );
    expect(forceSpell.finalHpDamage).toBe(19);

    // Corporeal ooze (immunePrecision + immuneCritical) preserves weapon + fire parts (fixes RE-010 wipe bug!)
    const vsOoze = resolveDamage(
      {
        parts: [
          { amount: 12, damageType: "slashing" },
          { amount: 14, damageType: "slashing", isPrecision: true },
          { amount: 5, damageType: "fire" },
        ],
      },
      { immunePrecision: true, immuneCritical: true },
    );
    expect(vsOoze.precisionStripped).toBe(14);
    expect(vsOoze.finalHpDamage).toBe(17);
  });

  it("resolves Evasion, Improved Evasion, Stalwart, and Mettle save-damage multipliers (RE-010)", () => {
    expect(
      resolveSaveDamageMultiplier(
        { saveType: "ref", saveEffect: "half", result: "pass" },
        { evasion: true, armorCategory: "light" },
      ),
    ).toEqual({ multiplier: 0, triggered: "evasion" });

    // Heavy armor disables Evasion -> standard half (0.5)
    expect(
      resolveSaveDamageMultiplier(
        { saveType: "ref", saveEffect: "half", result: "pass" },
        { evasion: true, armorCategory: "heavy" },
      ),
    ).toEqual({ multiplier: 0.5, triggered: "none" });

    // Improved Evasion on FAILED Reflex save -> half damage (0.5)
    const impEvFail = resolveDamage(
      {
        parts: [{ amount: 35, damageType: "fire" }],
        save: { saveType: "ref", saveEffect: "half", result: "fail" },
      },
      { saveFeatures: { improvedEvasion: true, armorCategory: "light" } },
    );
    expect(impEvFail.saveFeatureTriggered).toBe("improved-evasion");
    expect(impEvFail.finalHpDamage).toBe(17);

    // Stalwart on passed Fortitude partial/half in medium armor -> 0 damage
    const stalwartPass = resolveDamage(
      {
        parts: [{ amount: 40, damageType: "cold" }],
        save: { saveType: "fort", saveEffect: "half", result: "pass" },
      },
      { saveFeatures: { stalwart: true, armorCategory: "medium" } },
    );
    expect(stalwartPass.saveFeatureTriggered).toBe("stalwart");
    expect(stalwartPass.finalHpDamage).toBe(0);

    // Mettle on passed Will partial -> 0 damage
    const mettlePass = resolveDamage(
      {
        parts: [{ amount: 30, damageType: "untyped" }],
        save: { saveType: "will", saveEffect: "partial", result: "pass" },
      },
      { saveFeatures: { mettle: true } },
    );
    expect(mettlePass.saveFeatureTriggered).toBe("mettle");
    expect(mettlePass.finalHpDamage).toBe(0);
  });
});
