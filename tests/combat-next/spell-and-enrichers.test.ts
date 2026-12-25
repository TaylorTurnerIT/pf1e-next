import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  applyToAllTargets,
  enrichText,
  extractEnrichers,
  parseCheckEnricher,
  parseDamageEnricher,
  parseEffectEnricher,
  parseTemplateEnricher,
  renderEnricherHtml,
  type EnricherTargetActor,
} from "../../module/chat/next-enrichers";
import {
  buildSpellChatCardViewModel,
  computeConcentrationDC,
  createSeededRng,
  createSequenceRng,
  resolveConcentrationCheck,
  resolveSpellCast,
} from "../../module/combat-next/spell-resolver";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../..");

describe("P1-4: Target-Aware AoE Spell Resolver", () => {
  it("resolves Fireball vs 4 enemies (SR resisted, Evasion 0, Improved Evasion half-on-fail, Fire Immunity 0) and Fire Vulnerability (+50%)", () => {
    // Deterministic d20 roll sequence:
    // 1. Drow Mage SR check: d20(5) + CL 10 + SP 2 = 17 < SR 21 -> Resisted (no save rolled!)
    // 2. Rogue Reflex save: d20(12) + Ref 8 = 20 >= DC 18 -> Pass (Evasion -> 0!)
    // 3. Shadowdancer Reflex save: d20(3) + Ref 9 = 12 < DC 18 -> Fail (Improved Evasion -> half = 17!)
    // 4. Fire Elemental Reflex save: d20(4) + Ref 5 = 9 < DC 18 -> Fail (Fire Immunity -> 0!)
    const rng = createSequenceRng([5, 12, 3, 4]);

    const fireball = resolveSpellCast({
      id: "fireball-cast-1",
      spellName: "Fireball",
      spellLevel: 3,
      school: "Evocation",
      caster: { id: "pc-wiz", name: "Ezren", casterLevel: 10, spellPenetrationBonus: 2 },
      sr: true,
      save: { type: "ref", dc: 18, effect: "half" },
      damageParts: [{ amount: 35, damageType: "fire" }],
      template: { type: "burst", distance: 20 },
      targetFilter: "hostile",
      targets: [
        {
          id: "ally-fighter",
          name: "Valeros",
          disposition: "friendly",
          isNpc: false,
          saves: { fort: 10, ref: 4, will: 4 },
        },
        {
          id: "foe-drow",
          name: "Drow Mage",
          disposition: "hostile",
          sr: 21,
          saves: { fort: 4, ref: 6, will: 9 },
        },
        {
          id: "foe-rogue",
          name: "Goblin Rogue",
          disposition: "hostile",
          saves: { fort: 3, ref: 8, will: 2 },
          defenses: { saveFeatures: { evasion: true, armorCategory: "light" } },
        },
        {
          id: "foe-imp-evasion",
          name: "Shadowdancer",
          disposition: "hostile",
          saves: { fort: 5, ref: 9, will: 6 },
          defenses: { saveFeatures: { improvedEvasion: true, armorCategory: "light" } },
        },
        {
          id: "foe-fire-elem",
          name: "Fire Elemental",
          disposition: "hostile",
          saves: { fort: 6, ref: 5, will: 2 },
          defenses: { energyImmunity: ["fire"] },
        },
      ],
      rng,
    });

    // Friendly ally filtered out by targetFilter: "hostile"
    expect(fireball.skippedTargets).toHaveLength(1);
    expect(fireball.skippedTargets[0]).toMatchObject({
      targetId: "ally-fighter",
      reason: "disposition-filtered",
    });
    expect(fireball.outcomes).toHaveLength(4);

    // Enemy 1: SR resisted
    const drow = fireball.outcomes[0]!;
    expect(drow.targetId).toBe("foe-drow");
    expect(drow.affected).toBe(false);
    expect(drow.sr).toMatchObject({ checked: true, status: "resisted", total: 17, targetSr: 21, overcome: false });
    expect(drow.save?.status).toBe("skipped-sr");
    expect(drow.finalHpDamage).toBe(0);

    // Enemy 2: Evasion on passed Reflex -> 0 damage
    const rogue = fireball.outcomes[1]!;
    expect(rogue.save).toMatchObject({ status: "pass", total: 20 });
    expect(rogue.damage?.saveFeatureTriggered).toBe("evasion");
    expect(rogue.finalHpDamage).toBe(0);

    // Enemy 3: Improved Evasion on FAILED Reflex -> half damage (floor(35 * 0.5) = 17)
    const dancer = fireball.outcomes[2]!;
    expect(dancer.save).toMatchObject({ status: "fail", total: 12 });
    expect(dancer.damage?.saveFeatureTriggered).toBe("improved-evasion");
    expect(dancer.finalHpDamage).toBe(17);

    // Enemy 4: Fire Immunity -> 0 damage despite failed save
    const elem = fireball.outcomes[3]!;
    expect(elem.save).toMatchObject({ status: "fail", total: 9 });
    expect(elem.finalHpDamage).toBe(0);

    // Separate Fireball check for Fire Vulnerability (+50%) and Energy Resistance
    const vsFrostGiants = resolveSpellCast({
      spellName: "Fireball",
      spellLevel: 3,
      school: "Evocation",
      caster: { name: "Ezren", casterLevel: 10 },
      sr: true,
      save: { type: "ref", dc: 18, effect: "half" },
      damageParts: [{ amount: 35, damageType: "fire" }],
      targets: [
        {
          id: "frost-giant-fail",
          name: "Frost Giant",
          disposition: "hostile",
          saves: { fort: 12, ref: 3, will: 6 },
          defenses: { energyVulnerability: ["fire"] },
        },
        {
          id: "frost-giant-pass-resist",
          name: "Frost Giant Jarl",
          disposition: "hostile",
          saves: { fort: 14, ref: 6, will: 8 },
          defenses: {
            energyResistance: [{ energyType: "fire", value: 10, sourceLabel: "Resist Fire 10" }],
            energyVulnerability: ["fire"],
          },
        },
      ],
      // Giant 1 fails Ref (d20=5 -> 8 < 18): 35 * 1.5 = 52
      // Giant 2 passes Ref (d20=15 -> 21 >= 18): half = 17, vuln * 1.5 = floor(25.5) = 25 (+8), minus ER 10 = 15 (Bestiary p. 305)
      rng: createSequenceRng([5, 15]),
    });

    const giantFail = vsFrostGiants.outcomes[0]!;
    expect(giantFail.damage?.vulnerabilityBonusTotal).toBe(17);
    expect(giantFail.finalHpDamage).toBe(52);

    const giantPass = vsFrostGiants.outcomes[1]!;
    expect(giantPass.damage?.energyResistedTotal).toBe(10);
    expect(giantPass.damage?.vulnerabilityBonusTotal).toBe(8);
    expect(giantPass.finalHpDamage).toBe(15);
  });

  it("supports Stalwart and Mettle on Fortitude/Will partial spells", () => {
    const res = resolveSpellCast({
      spellName: "Phantasmal Killer (Partial)",
      spellLevel: 4,
      caster: { name: "Seoni", casterLevel: 10 },
      sr: false,
      save: { type: "fort", dc: 19, effect: "partial" },
      damageParts: [{ amount: 30, damageType: "untyped" }],
      targets: [
        {
          id: "inquisitor",
          name: "Inquisitor (Stalwart)",
          disposition: "hostile",
          saves: { fort: 11, ref: 5, will: 10 },
          defenses: { saveFeatures: { stalwart: true, armorCategory: "medium" } },
        },
        {
          id: "hexblade",
          name: "Champion (Mettle)",
          disposition: "hostile",
          saves: { fort: 10, ref: 4, will: 10 },
          defenses: { saveFeatures: { mettle: true } },
        },
      ],
      rng: createSequenceRng([12, 14]),
    });

    expect(res.outcomes[0]?.damage?.saveFeatureTriggered).toBe("stalwart");
    expect(res.outcomes[0]?.finalHpDamage).toBe(0);
    expect(res.outcomes[1]?.damage?.saveFeatureTriggered).toBe("mettle");
    expect(res.outcomes[1]?.finalHpDamage).toBe(0);
  });

  it("resolves Glitterdust batch Will save + Blinded condition while cleanly skipping SR (sr === false)", () => {
    // 3 enemies, including one with SR 28 (must be ignored because Glitterdust has sr: false).
    // Rolls are ONLY consumed for the 3 Will saves:
    // 1. Drow (Will +10): nat 1 -> ALWAYS fails -> Blinded!
    // 2. Orc (Will +2): d20(8) + 2 = 10 < 17 -> fails -> Blinded!
    // 3. Cleric (Will +9): d20(10) + 9 = 19 >= 17 -> passes -> NOT Blinded!
    const rng = createSequenceRng([1, 8, 10]);

    const glitter = resolveSpellCast({
      spellName: "Glitterdust",
      spellLevel: 2,
      school: "Conjuration",
      caster: { name: "Ezren", casterLevel: 7 },
      sr: false,
      save: { type: "will", dc: 17, effect: "negates" },
      conditions: [{ conditionId: "blinded", label: "Blinded", applyOn: "fail", duration: "7 rounds" }],
      targets: [
        { id: "drow-sr", name: "Drow Noble", disposition: "hostile", sr: 28, saves: { fort: 6, ref: 7, will: 10 } },
        { id: "orc", name: "Orc Brute", disposition: "hostile", sr: 0, saves: { fort: 7, ref: 2, will: 2 } },
        { id: "cleric", name: "Enemy Cleric", disposition: "hostile", sr: 20, saves: { fort: 6, ref: 3, will: 9 } },
      ],
      rng,
    });

    expect(glitter.srApplies).toBe(false);
    expect(glitter.outcomes).toHaveLength(3);

    for (const out of glitter.outcomes) {
      expect(out.sr.checked).toBe(false);
      expect(out.sr.status).toBe("not-applicable");
      expect(out.sr.overcome).toBe(true);
    }

    // Drow rolled natural 1 -> auto-fail despite high Will +10 and SR 28
    expect(glitter.outcomes[0]?.save).toMatchObject({ status: "fail", autoResult: "nat1-fail" });
    expect(glitter.outcomes[0]?.appliedConditions.map((c) => c.conditionId)).toEqual(["blinded"]);

    // Orc failed -> Blinded
    expect(glitter.outcomes[1]?.save?.status).toBe("fail");
    expect(glitter.outcomes[1]?.appliedConditions.map((c) => c.conditionId)).toEqual(["blinded"]);

    // Cleric passed -> no Blinded condition
    expect(glitter.outcomes[2]?.save?.status).toBe("pass");
    expect(glitter.outcomes[2]?.appliedConditions).toEqual([]);
  });

  it("integrates Shadow Conjuration + Solid Shadows (40% disbelieved floor on foes, 100% on willing ally)", () => {
    // Shadow Conjuration (base 20%, L4) + Solid Shadows (+20% -> 40% effective reality, L5 slot)
    // DC = 10 + 4 (base SL) + 6 (Int) + 2 (GSF Illusion) = 22
    // Targets:
    // 1. Hostile Archmage: passes Will disbelief (d20=15 + Will 10 = 25 >= 22) -> 40% reality -> 30 acid * 0.4 = 12
    // 2. Hostile Ogre: fails Will disbelief (d20=4 + Will 2 = 6 < 22) -> 100% reality -> 30 acid
    // 3. Willing Ally: skips disbelief save -> 100% reality -> full 30 (e.g. shadow buff/effect)
    const rng = createSequenceRng([15, 4]);

    const shadowRes = resolveSpellCast({
      spellName: "Shadow Conjuration (Acid Arrow)",
      spellLevel: 4,
      school: "Illusion (Shadow)",
      caster: { name: "Shadowcaster", casterLevel: 11 },
      sr: true,
      damageParts: [{ amount: 30, damageType: "acid" }],
      shadowMagic: {
        spellKey: "shadow_conjuration",
        solidShadows: true,
        casterStatMod: 6,
        spellFocusBonus: 2,
        mimickedSpellLevel: 2,
      },
      targets: [
        { id: "archmage", name: "Archmage", disposition: "hostile", saves: { fort: 5, ref: 6, will: 10 } },
        { id: "ogre", name: "Ogre", disposition: "hostile", saves: { fort: 9, ref: 2, will: 2 } },
        {
          id: "willing-ally",
          name: "Willing Ally",
          disposition: "friendly",
          isNpc: false,
          willing: true,
          saves: { fort: 8, ref: 8, will: 12 },
        },
      ],
      rng,
    });

    expect(shadowRes.shadowAnalytics?.effectiveReality).toBeCloseTo(0.4, 9);
    expect(shadowRes.shadowAnalytics?.effectiveSlotLevel).toBe(5);
    expect(shadowRes.shadowAnalytics?.legal).toBe(true);
    expect(shadowRes.originalBookVerified).toBe(false);

    // Disbelieved foe -> 40% floor
    const archmage = shadowRes.outcomes[0]!;
    expect(archmage.shadow).toMatchObject({
      disbeliefDc: 22,
      disbelieved: true,
      realityMultiplier: 0.4,
      realityPercent: 40,
      willing: false,
    });
    expect(archmage.finalHpDamage).toBe(12);

    // Believing foe -> 100% reality
    const ogre = shadowRes.outcomes[1]!;
    expect(ogre.shadow).toMatchObject({
      disbelieved: false,
      realityMultiplier: 1.0,
      realityPercent: 100,
    });
    expect(ogre.finalHpDamage).toBe(30);

    // Willing ally -> skips save, 100% reality
    const ally = shadowRes.outcomes[2]!;
    expect(ally.shadow).toMatchObject({
      willing: true,
      checked: false,
      disbelieved: false,
      realityMultiplier: 1.0,
      realityPercent: 100,
    });
    expect(ally.finalHpDamage).toBe(30);

    // Verify all 5 Shadow Magic reality tiers (20% / 40% / 60% / 80% / 100%) + secondary Reflex save
    const tierCases = [
      { spellKey: "shadow_conjuration" as const, solidShadows: false, expectedPct: 20, expectedDmg: 10 },
      { spellKey: "shadow_conjuration" as const, solidShadows: true, expectedPct: 40, expectedDmg: 20 },
      { spellKey: "greater_shadow_conjuration" as const, solidShadows: false, expectedPct: 60, expectedDmg: 30 },
      { spellKey: "greater_shadow_evocation" as const, solidShadows: true, expectedPct: 80, expectedDmg: 40 },
      { spellKey: "shades" as const, solidShadows: true, expectedPct: 100, expectedDmg: 50 },
    ];
    for (const tc of tierCases) {
      const r = resolveSpellCast({
        spellName: tc.spellKey,
        spellLevel: 9,
        caster: { name: "Illusionist", casterLevel: 17 },
        sr: false,
        damageParts: [{ amount: 50, damageType: "cold" }],
        shadowMagic: {
          spellKey: tc.spellKey,
          solidShadows: tc.solidShadows,
          disbeliefDc: 20,
          metamagicRod: tc.spellKey === "shades" && tc.solidShadows,
        },
        targets: [{ id: "f1", name: "Foe", disposition: "hostile", saves: { fort: 5, ref: 5, will: 15 } }],
        rng: createSequenceRng([10]), // 10 + 15 = 25 >= 20 -> disbelieved
      });
      expect(r.outcomes[0]?.shadow?.realityPercent).toBe(tc.expectedPct);
      expect(r.outcomes[0]?.finalHpDamage).toBe(tc.expectedDmg);
    }

    // Shadow Evocation (Solid Shadows 40%) + Secondary Reflex Half: 40 fire -> 16 real -> Ref pass -> 8 fire
    const shadowEvoc = resolveSpellCast({
      spellName: "Shadow Evocation (Fireball)",
      spellLevel: 5,
      caster: { name: "Illusionist", casterLevel: 11 },
      sr: false,
      save: { type: "ref", dc: 20, effect: "half" },
      damageParts: [{ amount: 40, damageType: "fire" }],
      shadowMagic: { spellKey: "shadow_evocation", solidShadows: true, disbeliefDc: 20 },
      targets: [{ id: "f1", name: "Scout", disposition: "hostile", saves: { fort: 5, ref: 10, will: 10 } }],
      // Disbelief roll 12 (+10=22 >= 20 -> disbelieved 40%), Reflex roll 12 (+10=22 >= 20 -> pass half)
      rng: createSequenceRng([12, 12]),
    });
    expect(shadowEvoc.outcomes[0]?.shadow?.realityPercent).toBe(40);
    expect(shadowEvoc.outcomes[0]?.save?.status).toBe("pass");
    expect(shadowEvoc.outcomes[0]?.finalHpDamage).toBe(8);
  });

  it("enforces PF1e SR caster level check rules (no nat-1 auto-fail / no nat-20 auto-pass) and friendly disposition filter", () => {
    // Nat-1 with CL 15 + SP 4 = 20 vs SR 20 -> STILL overcomes SR!
    // Nat-20 with CL 5 + SP 0 = 25 vs SR 26 -> STILL resisted!
    const nat1Overcome = resolveSpellCast({
      spellName: "Magic Missile",
      spellLevel: 1,
      caster: { name: "Archmage", casterLevel: 15, spellPenetrationBonus: 4 },
      sr: true,
      damageParts: [{ amount: 18, damageType: "force" }],
      targets: [
        { id: "sr20", name: "Golem", disposition: -1, sr: 20, saves: { fort: 5, ref: 5, will: 5 } },
      ],
      rng: createSequenceRng([1]),
    });
    expect(nat1Overcome.outcomes[0]?.sr).toMatchObject({ natural: 1, total: 20, overcome: true });
    expect(nat1Overcome.outcomes[0]?.finalHpDamage).toBe(18);

    const nat20Resisted = resolveSpellCast({
      spellName: "Magic Missile",
      spellLevel: 1,
      caster: { name: "Apprentice", casterLevel: 5 },
      sr: true,
      damageParts: [{ amount: 10, damageType: "force" }],
      targets: [
        { id: "sr26", name: "Elder Demon", disposition: -1, sr: 26, saves: { fort: 10, ref: 10, will: 10 } },
      ],
      rng: createSequenceRng([20]),
    });
    expect(nat20Resisted.outcomes[0]?.sr).toMatchObject({ natural: 20, total: 25, overcome: false });
    expect(nat20Resisted.outcomes[0]?.finalHpDamage).toBe(0);

    // Friendly-only filter skips hostile and neutral targets cleanly
    const massBuff = resolveSpellCast({
      spellName: "Haste",
      spellLevel: 3,
      caster: { name: "Ezren", casterLevel: 10 },
      sr: false,
      targetFilter: "friendly",
      targets: [
        { id: "ally-1", name: "Valeros", disposition: 1, isNpc: false, saves: { fort: 8, ref: 4, will: 4 } },
        { id: "neutral-1", name: "Bystander", disposition: 0, saves: { fort: 2, ref: 2, will: 2 } },
        { id: "foe-1", name: "Orc", disposition: -1, saves: { fort: 5, ref: 2, will: 1 } },
      ],
    });
    expect(massBuff.outcomes.map((o) => o.targetId)).toEqual(["ally-1"]);
    expect(massBuff.skippedTargets).toHaveLength(2);
  });

  it("supports deterministic seeded RNG reproducibility across repeated runs", () => {
    const buildCast = (seed: number) =>
      resolveSpellCast({
        spellName: "Cone of Cold",
        spellLevel: 5,
        caster: { name: "Wizard", casterLevel: 10 },
        sr: true,
        save: { type: "ref", dc: 20, effect: "half" },
        damageParts: [{ amount: 40, damageType: "cold" }],
        targets: [
          { id: "t1", name: "Fiend", disposition: "hostile", sr: 18, saves: { fort: 8, ref: 6, will: 7 } },
        ],
        rng: createSeededRng(seed),
      });

    expect(buildCast(1337)).toEqual(buildCast(1337));
  });
});

describe("P1-4: Exact PF1e Concentration Resolver (RE-010 Fix)", () => {
  it("computes all 6 core PF1e CRB p. 206 Concentration DC formulas accurately", () => {
    const sl = 3;

    // 1. Injury: 10 + damage + SL (fixes upstream RE-010 +5 bug!)
    const injury = computeConcentrationDC({ situation: "injury", spellLevel: sl, damageTaken: 14 });
    expect(injury.dc).toBe(27); // 10 + 14 + 3 = 27 (NOT 32!)
    expect(injury.formula).toBe("10 + damage + SL");
    expect(injury.originalBookVerified).toBe(false);

    // 2. Cast Defensively: 15 + 2*SL
    const defensive = computeConcentrationDC({ situation: "defensive", spellLevel: sl });
    expect(defensive.dc).toBe(21); // 15 + 6 = 21
    expect(defensive.formula).toBe("15 + 2*SL");

    // 3. Grappled: 10 + enemyCMB + SL
    const grappled = computeConcentrationDC({ situation: "grappled", spellLevel: sl, enemyCmb: 18 });
    expect(grappled.dc).toBe(31); // 10 + 18 + 3 = 31
    expect(grappled.formula).toBe("10 + enemyCMB + SL");

    // 4. Vigorous Motion: 10 + SL
    const vigorous = computeConcentrationDC({ situation: "vigorous", spellLevel: sl });
    expect(vigorous.dc).toBe(13); // 10 + 3 = 13
    expect(vigorous.formula).toBe("10 + SL");

    // 5. Violent Motion: 15 + SL
    const violent = computeConcentrationDC({ situation: "violent", spellLevel: sl });
    expect(violent.dc).toBe(18); // 15 + 3 = 18
    expect(violent.formula).toBe("15 + SL");

    // 6. Entangled: 15 + SL
    const entangled = computeConcentrationDC({ situation: "entangled", spellLevel: sl });
    expect(entangled.dc).toBe(18); // 15 + 3 = 18
    expect(entangled.formula).toBe("15 + SL");
  });

  it("resolves Concentration checks with exact boundary pass/fail (no nat-1/nat-20 auto rules)", () => {
    // Injury DC = 10 + 12 + 3 = 25; CL 10 + Int 6 + Combat Casting 0 = +16
    // Rolling 9 -> 25 >= 25 (passes exactly)
    const exactPass = resolveConcentrationCheck({
      situation: "injury",
      spellLevel: 3,
      damageTaken: 12,
      casterLevel: 10,
      castingAbilityMod: 6,
      rng: createSequenceRng([9]),
    });
    expect(exactPass.dc).toBe(25);
    expect(exactPass.total).toBe(25);
    expect(exactPass.passed).toBe(true);
    expect(exactPass.spellLost).toBe(false);

    // Rolling 8 -> 24 < 25 (fails; spell lost)
    const failByOne = resolveConcentrationCheck({
      situation: "injury",
      spellLevel: 3,
      damageTaken: 12,
      casterLevel: 10,
      castingAbilityMod: 6,
      rng: createSequenceRng([8]),
    });
    expect(failByOne.total).toBe(24);
    expect(failByOne.passed).toBe(false);
    expect(failByOne.spellLost).toBe(true);

    // Natural 1 STILL passes a caster level check if 1 + modifier >= DC (PF1e RAW)
    const natOneHighMod = resolveConcentrationCheck({
      situation: "vigorous",
      spellLevel: 1,
      casterLevel: 10,
      castingAbilityMod: 5,
      rng: createSequenceRng([1]),
    });
    expect(natOneHighMod.dc).toBe(11);
    expect(natOneHighMod.total).toBe(16);
    expect(natOneHighMod.passed).toBe(true);
  });
});

describe("P1-4: PF2e-Grade Inline Enrichers & Multi-Token applyToAllTargets", () => {
  it("parses and renders @Check, @Damage, @Effect, and @Template enrichers cleanly", () => {
    const check = parseCheckEnricher("@Check[type:will|dc:23]");
    expect(check).toMatchObject({
      kind: "check",
      checkType: "will",
      dc: 23,
      label: "Will DC 23",
    });
    const checkHtml = renderEnricherHtml(check!);
    expect(checkHtml).toContain('data-action="pf1-next-check"');
    expect(checkHtml).toContain('data-check-type="will"');
    expect(checkHtml).toContain('data-dc="23"');
    expect(checkHtml).toContain("Will DC 23");

    // GM Privacy hideDc omits DC number from player-facing rendered check
    const hiddenCheckHtml = renderEnricherHtml(check!, { hideDc: true });
    expect(hiddenCheckHtml).not.toContain("23");
    expect(hiddenCheckHtml).not.toContain("data-dc=");
    expect(hiddenCheckHtml).toContain("Will");

    const damage = parseDamageEnricher("@Damage[10d6[fire]]");
    expect(damage).toMatchObject({
      kind: "damage",
      formula: "10d6[fire]",
      damageTypes: ["fire"],
      label: "10d6 fire",
    });
    expect(damage?.parts).toEqual([{ formula: "10d6", damageType: "fire", tags: ["fire"] }]);
    const damageHtml = renderEnricherHtml(damage!);
    expect(damageHtml).toContain('data-action="pf1-next-damage"');
    expect(damageHtml).toContain('data-formula="10d6[fire]"');
    expect(damageHtml).toContain('data-damage-types="fire"');

    const effect = parseEffectEnricher("@Effect[Compendium.pf1-next.buffs.Item.haste]");
    expect(effect).toMatchObject({
      kind: "effect",
      uuid: "Compendium.pf1-next.buffs.Item.haste",
      label: "Haste",
    });
    const effectHtml = renderEnricherHtml(effect!);
    expect(effectHtml).toContain('data-action="pf1-next-effect"');
    expect(effectHtml).toContain('data-uuid="Compendium.pf1-next.buffs.Item.haste"');

    const template = parseTemplateEnricher("@Template[type:burst|distance:20]");
    expect(template).toMatchObject({
      kind: "template",
      templateType: "burst",
      distance: 20,
      units: "ft",
      label: "20-ft burst",
    });
    const templateHtml = renderEnricherHtml(template!);
    expect(templateHtml).toContain('data-action="pf1-next-template"');
    expect(templateHtml).toContain('data-template-type="burst"');
    expect(templateHtml).toContain('data-distance="20"');

    // Combined prose enrichment extracts and renders all 4 enrichers in place
    const prose =
      "Place @Template[type:burst|distance:20], roll @Check[type:will|dc:23], deal @Damage[10d6[fire]], or grant @Effect[Compendium.pf1-next.buffs.Item.haste].";
    const matches = extractEnrichers(prose);
    expect(matches.map((m) => m.enricher.kind)).toEqual(["template", "check", "damage", "effect"]);

    const enriched = enrichText(prose);
    expect(enriched).toContain('data-template-type="burst"');
    expect(enriched).toContain('data-check-type="will"');
    expect(enriched).toContain('data-formula="10d6[fire]"');
    expect(enriched).toContain('data-uuid="Compendium.pf1-next.buffs.Item.haste"');

    // Multi-part typed damage + semicolon syntax compatibility + XSS HTML escaping
    const multiDmg = parseDamageEnricher("@Damage[10d6[fire] + 2d6[acid]|traits:magic]");
    expect(multiDmg?.parts).toEqual([
      { formula: "10d6", damageType: "fire", tags: ["fire"] },
      { formula: "2d6", damageType: "acid", tags: ["acid"] },
    ]);
    expect(multiDmg?.traits).toEqual(["magic"]);

    const semiCheck = parseCheckEnricher("@Check[fortitude;dc=21;traits=poison]{<script>x</script>}");
    expect(semiCheck).toMatchObject({ checkType: "fort", dc: 21, traits: ["poison"] });
    const safeHtml = renderEnricherHtml(semiCheck!);
    expect(safeHtml).not.toContain("<script>");
    expect(safeHtml).toContain("&lt;script&gt;x&lt;/script&gt;");
  });

  it("applies effects to ALL 4/4 selected actors via applyToAllTargets (no early-return bug)", async () => {
    const createdByActor = new Map<string, Record<string, unknown>[]>();
    const updatedByActor = new Map<string, Record<string, unknown>[]>();
    const conditionsByActor = new Map<string, string[]>();

    const makeMockActor = (id: string, name: string, hasExistingHaste = false): EnricherTargetActor => {
      createdByActor.set(id, []);
      updatedByActor.set(id, []);
      conditionsByActor.set(id, []);

      const existingItems = hasExistingHaste
        ? [
          {
            id: `existing-haste-${id}`,
            name: "Haste",
            type: "buff",
            _stats: { compendiumSource: "Compendium.pf1-next.buffs.Item.haste" },
            update: async (data: Record<string, unknown>) => {
              updatedByActor.get(id)!.push(data);
            },
          },
        ]
        : [];

      return {
        id,
        name,
        itemTypes: { buff: existingItems },
        createEmbeddedDocuments: async (_embeddedName, docs) => {
          createdByActor.get(id)!.push(...docs);
        },
        setCondition: async (conditionId) => {
          conditionsByActor.get(id)!.push(conditionId);
        },
      };
    };

    const actors: EnricherTargetActor[] = [
      makeMockActor("pc-1", "Valeros", false),
      makeMockActor("pc-2", "Seoni", true), // already has inactive Haste -> should reactivate
      makeMockActor("pc-3", "Kyra", false),
      makeMockActor("pc-4", "Merisiel", false),
    ];

    const result = await applyToAllTargets(actors, {
      uuid: "Compendium.pf1-next.buffs.Item.haste",
      name: "Haste",
      level: 10,
      durationSeconds: 60,
    });

    // All 4/4 targets MUST be updated/created
    expect(result.totalTargets).toBe(4);
    expect(result.appliedCount).toBe(4);
    expect(result.createdCount).toBe(3);
    expect(result.updatedCount).toBe(1);
    expect(result.failedCount).toBe(0);

    expect(createdByActor.get("pc-1")).toHaveLength(1);
    expect(updatedByActor.get("pc-2")).toHaveLength(1);
    expect(createdByActor.get("pc-3")).toHaveLength(1);
    expect(createdByActor.get("pc-4")).toHaveLength(1);

    // Ensure cloned payloads are distinct objects per actor (no shared mutation)
    const doc1 = createdByActor.get("pc-1")![0]!;
    const doc3 = createdByActor.get("pc-3")![0]!;
    expect(doc1).not.toBe(doc3);
    expect((doc1.system as Record<string, unknown>).active).toBe(true);
    expect((doc1.system as Record<string, unknown>).level).toBe(10);
  });
});

describe("P1-4: Progressive-Disclosure Chat Card View Model, Template & GM Privacy Mode", () => {
  it("keeps spell card clean, enforces GM Privacy Mode, and renders collapsed <details> template", () => {
    const resolution = resolveSpellCast({
      spellName: "Fireball",
      spellLevel: 3,
      school: "Evocation",
      caster: { name: "Drow Evoker", casterLevel: 10, isNpc: true },
      sr: true,
      save: { type: "ref", dc: 19, effect: "half" },
      damageParts: [{ amount: 35, damageType: "fire" }],
      conditions: [{ conditionId: "blinded", label: "Blinded", applyOn: "fail" }],
      targets: [
        {
          id: "npc-rogue",
          name: "Assassin",
          disposition: "hostile",
          isNpc: true,
          sr: 22,
          saves: { fort: 5, ref: 11, will: 4 },
          defenses: { saveFeatures: { evasion: true, armorCategory: "light" } },
        },
        {
          id: "npc-brute",
          name: "Ogre",
          disposition: "hostile",
          isNpc: true,
          saves: { fort: 9, ref: 2, will: 3 },
        },
      ],
      // Assassin SR check: 15 + 10 = 25 >= 22 (overcome), Ref save: 10 + 11 = 21 >= 19 (pass -> Evasion 0)
      // Ogre Ref save: 5 + 2 = 7 < 19 (fail -> 35 fire, Blinded)
      rng: createSequenceRng([15, 10, 5]),
    });

    // Player view with GM Privacy Mode enabled: NEVER leaks NPC save bonuses (+11, +2), SR (22),
    // NPC spell DC (19), NPC Evasion/Immunity labels, or mitigated NPC HP damage
    const playerVm = buildSpellChatCardViewModel(resolution, {
      viewer: "player",
      gmPrivacyMode: true,
    });
    expect(playerVm.actions.save?.dc).toBeNull();
    expect(playerVm.actions.save?.label).toBe("Reflex Save");
    expect(playerVm.targets[0]?.summaryText).toBe("Passed");
    expect(playerVm.targets[0]?.summaryText).not.toContain("Evasion");
    expect(playerVm.targets[1]?.summaryText).toBe("Failed (Blinded)");
    expect(playerVm.targets[1]?.summaryText).not.toContain("35 fire");

    const playerDetailText = playerVm.detailRows.flatMap((r) => r.lines).join("\n");
    expect(playerDetailText).not.toContain("SR 22");
    expect(playerDetailText).not.toContain("+11");
    expect(playerDetailText).not.toContain("DC 19");
    expect(playerDetailText).not.toContain("Evasion");

    // GM view includes full itemized math and exact Evasion/damage summary inside collapsed disclosure details
    const gmVm = buildSpellChatCardViewModel(resolution, {
      viewer: "gm",
      gmPrivacyMode: true,
    });
    expect(gmVm.actions.save?.dc).toBe(19);
    expect(gmVm.actions.save?.label).toBe("Reflex DC 19");
    expect(gmVm.targets[0]?.summaryText).toBe("Passed (Evasion: 0)");
    expect(gmVm.targets[1]?.summaryText).toBe("Failed (35 fire, Blinded)");
    const gmDetailText = gmVm.detailRows.flatMap((r) => r.lines).join("\n");
    expect(gmDetailText).toContain("SR 22");
    expect(gmDetailText).toContain("+11");
    expect(gmDetailText).toContain("DC 19");

    // NPC caster vs PC target: player sees PC's own save roll/bonus, NEVER the NPC caster's hidden DC
    const npcVsPc = resolveSpellCast({
      spellName: "Hold Person",
      spellLevel: 3,
      caster: { name: "Drow Cleric", casterLevel: 9, isNpc: true },
      sr: false,
      save: { type: "will", dc: 19, effect: "negates" },
      targets: [
        { id: "pc-1", name: "Valeros", disposition: "friendly", isNpc: false, saves: { fort: 9, ref: 5, will: 4 } },
      ],
      rng: createSequenceRng([12]),
    });
    const npcVsPcPlayerVm = buildSpellChatCardViewModel(npcVsPc, {
      viewer: "player",
      gmPrivacyMode: true,
    });
    const npcVsPcDetail = npcVsPcPlayerVm.detailRows.flatMap((r) => r.lines).join("\n");
    expect(npcVsPcDetail).toContain("d20(12) +4 = 16");
    expect(npcVsPcDetail).not.toContain("DC 19");

    // Verify Handlebars template enforces collapsed <details> progressive disclosure and zero clutter
    const hbs = fs.readFileSync(
      path.join(REPO_ROOT, "public/templates/chat/spell-next-card.hbs"),
      "utf8",
    );
    expect(hbs).toContain("<details class=\"pf1-next-disclosure\">");
    expect(hbs).not.toMatch(/<details[^>]*\bopen\b/);
    expect(hbs).toContain("{{target.summaryText}}");
    expect(hbs).toContain("{{actions.save.label}}");
  });
});

describe("P1-4: Upstream Bugfix Source Regression Assertions", () => {
  it("fixes module/chat/text-enrichers.mjs onApply() multi-actor loop early return", () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, "module/chat/text-enrichers.mjs"),
      "utf8",
    );

    const fnStart = src.indexOf("export async function onApply(");
    expect(fnStart).toBeGreaterThan(-1);
    const nextFnStart = src.indexOf("export async function onToggle(", fnStart);
    expect(nextFnStart).toBeGreaterThan(fnStart);

    const onApplyBody = src.slice(fnStart, nextFnStart);
    const loopStart = onApplyBody.indexOf("for (const actor of actors)");
    expect(loopStart).toBeGreaterThan(-1);

    const returnPos = onApplyBody.indexOf("return Promise.all(promises);");
    expect(returnPos).toBeGreaterThan(loopStart);

    // Ensure `return Promise.all(promises);` appears AFTER the closing brace of the `for` loop, not inside it.
    const betweenLoopAndReturn = onApplyBody.slice(loopStart, returnPos);
    const openBraces = (betweenLoopAndReturn.match(/\{/g) ?? []).length;
    const closeBraces = (betweenLoopAndReturn.match(/\}/g) ?? []).length;
    expect(openBraces).toBeGreaterThan(0);
    expect(openBraces).toBe(closeBraces);

    // Ensure itemData is cloned per actor so multi-token apply cannot mutate shared state
    expect(onApplyBody).toContain("foundry.utils.deepClone(itemData)");
  });

  it("fixes RE-010 injury Concentration DC (15 -> 10) in module/registry/actions/concentration.mjs", () => {
    const src = fs.readFileSync(
      path.join(REPO_ROOT, "module/registry/actions/concentration.mjs"),
      "utf8",
    );

    expect(src).toContain('baseDC: "10[Base] + @sl[Spell Level] + @damage[Damage]"');
    expect(src).not.toContain('baseDC: "15[Base] + @sl[Spell Level] + @damage[Damage]"');
    // Defensive (15 + 2*SL) and Entangled (15 + SL) remain intact per CRB p. 206
    expect(src).toContain('baseDC: "15[Base] + @sl[Spell Level] * 2"');
    expect(src).toContain('baseDC: "15[Base] + @sl[Spell Level]"');
  });
});
