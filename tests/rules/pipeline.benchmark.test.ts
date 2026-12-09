import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";

import type { PF1BonusType, PF1RuleElementSource } from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  type ActorItemInput,
  type ActorPipelineInput,
} from "../../module/rules/index";

/**
 * Builds a realistic Level-15 fully buffed Pathfinder 1e actor containing:
 * - 120 total actor items (classes, feats, class features, equipment, consumables, skills)
 * - 40 active buffs spanning all 14 Rule Element types, formulas, brackets, and predicates
 */
function buildLevel15FullyBuffedActor(): ActorPipelineInput {
  const items: ActorItemInput[] = [];

  // 1. 120 core character items (features, feats, gear, skills, utility items)
  for (let i = 0; i < 120; i += 1) {
    const rules: PF1RuleElementSource[] = [];

    if (i === 0) {
      rules.push({
        key: "ArchetypeReplace",
        sourceTag: "archetype-weapon-master",
        baseClassTag: "fighter",
        replaces: [{ featureTag: "armor_training" }],
        alters: [{ featureTag: "weapon_training", delayToLevel: 3 }],
        adds: [{ uuid: "Compendium.pf1.class-abilities.Item.weapon-guard", featureTag: "weapon_guard", level: 2 }],
      });
    } else if (i === 1) {
      rules.push(
        {
          key: "ChoiceSet",
          flag: "weaponFocus",
          prompt: "Choose Weapon",
          choices: { query: "weapons" },
          rollOptionPrefix: "self:weapon-focus",
          eitrGroupUpgrade: true,
        },
        {
          key: "FlatModifier",
          selector: "melee-attack",
          value: 1,
          bonusType: "untyped",
          sourceTag: "feat-weapon-focus",
          label: "Weapon Focus",
          predicate: ["self:weapon-focus:falchion"],
        },
      );
    } else if (i === 2) {
      rules.push(
        {
          key: "RollOption",
          domain: "attack",
          option: "self:mode:power-attack",
          toggleable: true,
          defaultValue: true,
          placement: "combat-dock",
        },
        {
          key: "FlatModifier",
          selector: "melee-attack",
          value: "-(1 + floor(@attributes.bab.total / 4))",
          bonusType: "penalty",
          sourceTag: "feat-power-attack-atk",
          predicate: ["self:mode:power-attack"],
        },
        {
          key: "FlatModifier",
          selector: "melee-damage",
          value: "(1 + floor(@attributes.bab.total / 4)) * 3",
          bonusType: "untyped",
          sourceTag: "feat-power-attack-dmg",
          predicate: ["self:mode:power-attack"],
        },
      );
    } else if (i === 3) {
      rules.push({
        key: "GrantItem",
        uuid: "Compendium.pf1.feats.Item.improved-critical",
        minLevel: 8,
        trackAsBonusFeat: true,
      });
    } else if (i === 4) {
      rules.push({
        key: "CriticalSpec",
        selector: "weapon-attack",
        threatExpansionSource: "improved-critical",
        threatRangeMultiplier: 2,
        confirmBonus: 4,
      });
    } else if (i === 5) {
      rules.push({
        key: "StatReplacement",
        target: "init",
        replacesAbility: "dex",
        withAbility: "cha",
        mode: "replace-if-higher",
      });
    } else if (i === 6) {
      rules.push({
        key: "Aura",
        slug: "aura-of-courage",
        radiusFt: 10,
        affects: "self-and-allies",
        effects: [
          {
            inlineRules: [
              { key: "FlatModifier", selector: "will", value: 4, bonusType: "morale", predicate: ["source:fear"] },
            ],
          },
        ],
      });
    } else if (i === 7) {
      rules.push({
        key: "ActionTrigger",
        event: "on-attack-roll",
        actionCost: "immediate",
        weaponPreconditions: { meleeOnly: true, handedness: ["1h", "2h"] },
        outcome: { kind: "prompt-reaction", promptLabel: "Counterstrike", opposedRoll: "attack", onSuccess: "riposte" },
      });
    } else if (i === 8) {
      rules.push({
        key: "MetamagicModifier",
        metamagicId: "quicken",
        slotLevelAdjust: 4,
        spontaneousCastingTime: "swift",
        effects: {},
      });
    } else if (i < 40) {
      // Passive magic items, skill feats, and traits
      const selectors = ["skill:per", "skill:int", "skill:ste", "fort", "ref", "will", "init", "cmb", "cmd"];
      const types: PF1BonusType[] = ["competence", "trait", "insight", "luck", "circumstance", "untyped"];
      rules.push({
        key: "FlatModifier",
        selector: selectors[i % selectors.length]!,
        value: (i % 4) + 1,
        bonusType: types[i % types.length]!,
        sourceTag: `item-gear-${i}`,
        label: `Gear Feature ${i}`,
      });
    }

    items.push({
      id: `item-${i}`,
      name: `Item ${i}`,
      tag: `item-${i}`,
      type: i < 20 ? "feat" : "equipment",
      enabled: true,
      isPhysicalGear: i >= 20,
      isConstantMagicBonus: i >= 20 && i < 60,
      rules,
    });
  }

  // 2. 40 active buffs (spells, bardic performance, potions, stances, DR/ER, reach, situational)
  const buffBonusTypes: PF1BonusType[] = [
    "enhancement",
    "morale",
    "luck",
    "sacred",
    "insight",
    "deflection",
    "naturalArmorEnhancement",
    "resistance",
    "competence",
    "dodge",
    "alchemical",
    "circumstance",
  ];
  const buffSelectors = [
    "ac",
    "attack",
    "melee-attack",
    "melee-damage",
    "all-saves",
    "fort",
    "ref",
    "will",
    "init",
    "cmd",
    "str",
    "dex",
    "con",
    "cmb",
  ];

  for (let b = 0; b < 40; b += 1) {
    const buffRules: PF1RuleElementSource[] = [];
    if (b === 0) {
      buffRules.push({
        key: "FlatModifier",
        selector: "reach",
        value: 5,
        bonusType: "untyped",
        sourceTag: "buff-long-arm",
        label: "Long Arm",
      });
    } else if (b === 1) {
      buffRules.push({
        key: "ResistanceDR",
        kind: "dr",
        value: 10,
        bypass: { logic: "and", traits: ["adamantine"] },
        poolMax: "min(150, @level * 10)",
        label: "Stoneskin",
      });
    } else if (b === 2) {
      buffRules.push({
        key: "ResistanceDR",
        kind: "energy-resistance",
        value: {
          field: "actor:level",
          brackets: [
            { start: 1, end: 6, value: 10 },
            { start: 7, end: 10, value: 20 },
            { start: 11, value: 30 },
          ],
        },
        energyTypes: ["fire", "cold"],
        label: "Resist Energy",
      });
    } else if (b === 3) {
      buffRules.push({
        key: "DamageDice",
        selector: "weapon-damage",
        diceNumber: 2,
        dieSize: "d6",
        damageType: "holy",
        category: "energy",
        multiplyOnCrit: false,
        predicate: ["target:alignment:evil"],
        label: "Holy Weapon",
      });
    } else if (b === 4) {
      buffRules.push({
        key: "SpellEffectLink",
        effectUuid: "Compendium.pf1.buffs.Item.haste",
        targetScope: "allies-in-template",
        applyOn: "cast",
        duration: { formula: "@level", units: "round" },
        label: "Haste",
      });
    } else {
      const sel = buffSelectors[b % buffSelectors.length]!;
      const bt = buffBonusTypes[b % buffBonusTypes.length]!;
      const isSituational = b % 7 === 0;
      buffRules.push({
        key: "FlatModifier",
        selector: sel,
        value: b % 3 === 0 ? "floor(@details.level.value / 5) + 1" : (b % 5) + 1,
        bonusType: bt,
        sourceTag: `buff-${b}`,
        label: `Active Buff ${b}`,
        ...(isSituational ? { predicate: ["attack:flanking", "target:alignment:evil"] } : {}),
      });
    }

    items.push({
      id: `buff-${b}`,
      name: `Buff ${b}`,
      tag: `buff-${b}`,
      type: "buff",
      enabled: true,
      rules: buffRules,
    });
  }

  return {
    actorId: "level-15-benchmark-actor",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: { options: new Set<string>(), values: new Map<string, number | string>() },
    items,
    baseAbilities: { str: 20, dex: 16, con: 16, int: 12, wis: 14, cha: 16 },
    baseSize: "med",
    stature: "tall",
    level: 15,
    bab: 15,
    baseSaves: { fort: 9, ref: 5, will: 5 },
    classes: { fighter: 15 },
    baseClassFeatures: [
      { classTag: "fighter", featureTag: "armor_training", minLevel: 3 },
      { classTag: "fighter", featureTag: "weapon_training", minLevel: 5 },
    ],
    equippedArmors: [
      { id: "mithral-plate", name: "+4 Mithral Full Plate", kind: "armor", baseAC: 9, enhAC: 4, maxDex: 3 },
      { id: "heavy-shield", name: "+3 Heavy Steel Shield", kind: "shield", baseAC: 2, enhAC: 3, maxDex: null },
    ],
    storedChoices: { weaponFocus: "falchion" },
    knownSkills: ["per", "int", "ste", "acr", "cli", "swi"],
  };
}

describe("Level-15 Fully Buffed Actor Benchmark (120 items + 40 buffs)", () => {
  it("prepares Stages 1-4 in <5 ms and evaluates Stage 5 roll context in <1 ms", () => {
    const pipeline = createActorPreparationPipeline();
    const input = buildLevel15FullyBuffedActor();

    // Sanity check input scale: 120 items + 40 buffs = 160 items total
    expect(input.items).toHaveLength(160);

    // JIT warm-up
    for (let w = 0; w < 10; w += 1) {
      const warmed = pipeline.prepare(input);
      pipeline.evaluateRollContext(warmed, "melee-attack", ["attack:flanking", "target:alignment:evil"]);
    }

    const runs = 100;
    const prepTimes: number[] = [];
    const stage5Times: number[] = [];
    let lastPrepared = pipeline.prepare(input);

    for (let r = 0; r < runs; r += 1) {
      const t0 = performance.now();
      lastPrepared = pipeline.prepare(input);
      const t1 = performance.now();
      prepTimes.push(t1 - t0);

      const s0 = performance.now();
      pipeline.evaluateRollContext(lastPrepared, "melee-attack", ["attack:flanking", "target:alignment:evil"]);
      const s1 = performance.now();
      stage5Times.push(s1 - s0);
    }

    prepTimes.sort((a, b) => a - b);
    stage5Times.sort((a, b) => a - b);

    const meanPrep = prepTimes.reduce((acc, v) => acc + v, 0) / runs;
    const p50Prep = prepTimes[Math.floor(runs * 0.5)]!;
    const p95Prep = prepTimes[Math.floor(runs * 0.95)]!;
    const p50Stage5 = stage5Times[Math.floor(runs * 0.5)]!;

    // Verify full derived outputs were computed cleanly
    expect(lastPrepared.stage4.derived.reach.melee).toBe(10); // 5 ft base + 5 ft Long Arm
    expect(lastPrepared.stage4.derived.defenses.dr).toHaveLength(1);
    expect(lastPrepared.stage4.derived.defenses.energyResistance.get("fire")).toBe(30);
    expect(lastPrepared.stage4.derived.auras).toHaveLength(1);
    expect(lastPrepared.stage4.derived.ac.normal).toBeGreaterThan(25);

    // Performance budget assertion: <5 ms for Stages 1-4 preparation!
    expect(p50Prep).toBeLessThan(5);
    expect(meanPrep).toBeLessThan(5);
    expect(p95Prep).toBeLessThan(5);
    expect(p50Stage5).toBeLessThan(1);

    // Print concise telemetry for CI & task summary reporting
    console.info(
      `[PF1e-Next Benchmark] L15 (120 items + 40 buffs): mean=${meanPrep.toFixed(3)}ms p50=${p50Prep.toFixed(3)}ms p95=${p95Prep.toFixed(3)}ms stage5_p50=${p50Stage5.toFixed(3)}ms`,
    );
  });
});
