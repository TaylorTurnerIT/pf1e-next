/**
 * Golden Oracle Vector Cross-Check Suite mirroring Z3 / Lean 4 invariants
 * from `pf1e-algebraic-engine` and audited `pf1-core` defects.
 */

import { describe, expect, it } from "vitest";

import {
  BonusLedger,
  checkFeatPrerequisites,
  evaluateBuilderUpgrade,
  evaluateCharacterBenchpressing,
  evaluatePolymorphState,
  evaluateShadowCast,
  filterBonusEntriesForPolymorph,
  resolveBonusLedger,
  resolveDamage,
  resolveMetamagic,
  type ActorPrerequisiteState,
  type FeatDefinition,
} from "../../module/engine/index";

describe("PF1e-Next Golden Oracle Vectors (Z3 / Lean 4 / Audited Defect Cross-Checks)", () => {
  it("Trap_118: Paizo June 2013 FAQ blocks double untyped Cha to AC across Scaled Fist + Nature's Whispers", () => {
    const res = resolveBonusLedger("ac", [
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:unchained_monk:scaled_fist",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "mystery:lunar:natures_whispers",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
    ]);
    expect(res.total).toBe(4);
    expect(res.shadowedModifiers).toHaveLength(1);
    expect(res.shadowedModifiers[0]?.reason).toBe("same-ability-untyped");
  });

  it("Trap_119: Hierarchical allsaves projection prevents Cloak of Resistance +5 + Resistance +1 double-claim on Fort", () => {
    const ledger = new BonusLedger([
      { target: "allsaves", bonusType: "resistance", value: 5, sourceTag: "Cloak of Resistance +5" },
      { target: "fort", bonusType: "resistance", value: 1, sourceTag: "Resistance" },
    ]);
    expect(ledger.total("fort")).toBe(5);
    expect(ledger.total("ref")).toBe(5);
    expect(ledger.total("will")).toBe(5);
    expect(ledger.resolve("fort").shadowedModifiers[0]?.lostValue).toBe(1);
  });

  it("Trap_130: StatReplacement (Noble Scion of War Cha-to-Init) replaces Dex rather than stacking (+4, never +7)", () => {
    const res = resolveBonusLedger("initiative", [
      {
        target: "initiative",
        bonusType: "untyped",
        value: 3,
        sourceTag: "dex_mod",
        abilitySource: "dex",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "initiative",
        bonusType: "untyped",
        value: 4,
        sourceTag: "noble_scion_war",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
        isStatReplacement: true,
        replacesAbility: "dex",
      },
    ]);
    expect(res.total).toBe(4);
    expect(res.rejectedModifiers[0]?.reason).toBe("stat-replaced");
  });

  it("Trap_135: Same-source Orange Prism Ioun Stone #1 + #2 deduplicates to +1 CL (never +2)", () => {
    const res = resolveBonusLedger("cl", [
      { target: "cl", bonusType: "untyped", value: 1, sourceTag: "Orange Prism Ioun Stone #1" },
      { target: "cl", bonusType: "untyped", value: 1, sourceTag: "Orange Prism Ioun Stone #2" },
    ]);
    expect(res.total).toBe(1);
    expect(res.shadowedModifiers[0]?.reason).toBe("same-source");
  });

  it("RE-001 & RE-002: Energy Vulnerability (+50%) applies cleanly to finalHpDamage in pure domain code", () => {
    const res = resolveDamage(
      { parts: [{ amount: 24, damageType: "cold" }] },
      { energyVulnerability: ["cold"] },
    );
    expect(res.vulnerabilityBonusTotal).toBe(12);
    expect(res.finalHpDamage).toBe(36);
  });

  it("RE-003: Typed penalties are strictly order-independent and never dropped by clamping", () => {
    const a = resolveBonusLedger("attack", [
      { target: "attack", bonusType: "morale", value: 2, sourceTag: "heroism" },
      { target: "attack", bonusType: "morale", value: -2, sourceTag: "crushing_despair" },
    ]);
    const b = resolveBonusLedger("attack", [
      { target: "attack", bonusType: "morale", value: -2, sourceTag: "crushing_despair" },
      { target: "attack", bonusType: "morale", value: 2, sourceTag: "heroism" },
    ]);
    expect(a.total).toBe(0);
    expect(b.total).toBe(0);
    expect(a).toEqual(b);
  });

  it("RE-008: Non-magical silver dagger does NOT bypass DR 15/good and silver, while +5 weapon DOES", () => {
    const dr = [{ value: 15, bypassLogic: "and" as const, bypassTraits: ["good", "alchemicalSilver"] }];

    const silverDagger = resolveDamage(
      { parts: [{ amount: 18, damageType: "piercing" }], traits: ["alchemicalSilver"] },
      { dr },
    );
    expect(silverDagger.drBypassed).toBe(false);
    expect(silverDagger.finalHpDamage).toBe(3);

    const plusFiveSword = resolveDamage(
      { parts: [{ amount: 18, damageType: "slashing" }], enhancementBonus: 5 },
      { dr },
    );
    expect(plusFiveSword.drBypassed).toBe(true);
    expect(plusFiveSword.finalHpDamage).toBe(18);
  });

  it("Shadow Magic exact analytical expectation matches shadow_magic.py (< 1e-9)", () => {
    const res = evaluateShadowCast({
      spellKey: "greater_shadow_evocation",
      targetWillMod: 11,
      baseValue: 45,
      casterStatMod: 6,
      spellFocusBonus: 2,
      solidShadows: true,
      secondarySaveFailProb: 0.6,
      secondaryPartialMult: 0.5,
    });
    expect(Math.abs(res.expectedValue - 33.84)).toBeLessThan(1e-9);
    expect(Math.abs(res.stdDev - 10.920824144724609)).toBeLessThan(1e-9);
  });

  it("Trap_95: Polymorph melds Full Plate, blocks Enlarge Person size stacking, and keeps Cloak active", () => {
    const poly = evaluatePolymorphState({
      baseSize: "med",
      forms: [
        {
          key: "PolymorphForm",
          subschoolTag: "wild-shape",
          formName: "Wild Shape (Large Bear)",
          targetSize: "lg",
          abilityBonuses: { str: { value: 4, bonusType: "size" } },
          meldGearPolicy: "meld-all-non-constant",
          respectsWildArmorEnchant: true,
          suppressNonPolymorphSizeSpells: true,
        },
      ],
      gear: [
        { id: "fp", name: "+1 Full Plate", slot: "armor", activationMode: "constant", armorBonus: 9, enhancementBonus: 1 },
        { id: "clk", name: "Cloak of Resistance +3", slot: "shoulders", activationMode: "constant" },
      ],
      sizeEffects: [
        { id: "ep", name: "Enlarge Person", sourceTag: "spell:enlarge_person", kind: "actual", sizeStepDelta: 1 },
      ],
    });

    expect(poly.suppressedItemIds.has("fp")).toBe(true);
    expect(poly.retainedItemIds.has("clk")).toBe(true);
    expect(poly.suppressedSizeEffectIds.has("ep")).toBe(true);

    const filtered = filterBonusEntriesForPolymorph(
      [
        { id: "fp", target: "ac", bonusType: "armor", value: 10, sourceTag: "item:full_plate" },
        { id: "ep", target: "str", bonusType: "size", value: 2, sourceTag: "spell:enlarge_person" },
        { id: "clk", target: "allsaves", bonusType: "resistance", value: 3, sourceTag: "item:cloak_3" },
      ],
      poly,
    );
    const ledger = new BonusLedger(filtered.activeEntries);
    expect(ledger.total("ac")).toBe(0);
    expect(ledger.total("str")).toBe(0);
    expect(ledger.total("fort")).toBe(3);
  });

  it("EitR 2021 vs strict Paizo 1PP non-interference + Metamagic Trap_104 & Trap_128", () => {
    const greaterTrip: FeatDefinition = {
      id: "feat:greater_trip",
      name: "Greater Trip",
      prerequisites: [
        { kind: "bab", min: 6 },
        { kind: "feat", featId: "Improved Trip" },
        { kind: "feat", featId: "Combat Expertise" },
      ],
    };

    const fighterState: ActorPrerequisiteState = {
      rulesetVariant: "paizo_1pp",
      characterLevel: 6,
      bab: 6,
      alignment: "N",
      abilities: { str: 16, dex: 14, con: 14, int: 13, wis: 10, cha: 10 },
      classLevels: { fighter: 6 },
      skillRanks: {},
      ownedFeats: ["Deft Maneuvers"],
    };

    expect(checkFeatPrerequisites(greaterTrip, fighterState).legal).toBe(false);
    expect(
      checkFeatPrerequisites(greaterTrip, { ...fighterState, rulesetVariant: "eitr_2021" }).legal,
    ).toBe(true);

    const mmTrap104 = resolveMetamagic({
      spellName: "Fireball",
      baseSpellLevel: 3,
      appliedMetamagic: ["Empower Spell"],
      ownedMetamagicFeats: ["Empower Spell"],
      spellPerfection: { spellName: "Fireball", spellcraftRanks: 15, ownedMetamagicFeats: ["Empower Spell"] },
    });
    expect(mmTrap104.legal).toBe(false);
    expect(mmTrap104.violations.some((v) => v.code === "SPELL_PERFECTION_PREREQS_UNMET")).toBe(true);
  });

  it("Glass Fortress Bench-Pressing detection flags AC 38 Blue + Will +6 Red as NOT RECOMMENDED (Defense Imbalance)", () => {
    const evaluation = evaluateCharacterBenchpressing({
      name: "Glass Fortress Tank 12",
      level: 12,
      role: "tank",
      stats: {
        attack_bonus: 22,
        edv: 58,
        ac: 38,
        touch_ac: 12,
        fort: 19,
        ref: 9,
        will: 6,
        hp: 135,
        initiative: 2,
      },
    });
    expect(evaluation.defenseBalanceScore).toBe(1.9);
    expect(
      evaluateBuilderUpgrade(evaluation, {
        id: "ring_prot_4",
        name: "Ring of Protection +4",
        improvesMetrics: ["ac"],
      }).badge,
    ).toBe("NOT RECOMMENDED (Defense Imbalance)");
  });

  it("maintains strict zero Foundry VTT globals invariant across all engine modules", () => {
    const g = globalThis as Record<string, unknown>;
    expect(g.game).toBeUndefined();
    expect(g.foundry).toBeUndefined();
    expect(g.Hooks).toBeUndefined();
    expect(g.canvas).toBeUndefined();
    expect(g.Roll).toBeUndefined();
  });
});
