import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { assertFuzz } from "../fuzz/_fuzz-config";

import {
  PF1_BONUS_TYPES,
  type PF1BonusType,
  type PF1RuleElementSource,
  type RollContext,
} from "../../module/engine/types";
import {
  ActorPreparationPipeline,
  RulesBonusLedger,
  createActorPreparationPipeline,
  evaluateRollContext,
  type ActorPipelineInput,
  type LedgerModifierEntry,
} from "../../module/rules/index";

function emptyContext(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

function baseInput(overrides: Partial<ActorPipelineInput> = {}): ActorPipelineInput {
  return {
    actorId: "test-actor",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: emptyContext(),
    baseAbilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 },
    baseSize: "med",
    stature: "tall",
    level: 5,
    bab: 5,
    baseSaves: { fort: 4, ref: 1, will: 1 },
    ...overrides,
  };
}

describe("5-Stage Acyclic ActorPreparationPipeline", () => {
  it("enforces Stage 1 -> Stage 5 strict acyclicity and freezes Stage 2 ability mods", () => {
    const pipeline = new ActorPreparationPipeline();
    const prepared = pipeline.prepare(baseInput({
      rules: [
        {
          key: "FlatModifier",
          selector: "str",
          value: 4,
          bonusType: "enhancement",
          label: "Belt of Giant Strength +4",
          sourceTag: "belt-str",
        },
        // Attempt a deferred Stage-5/3 cycle targeting an ability score
        {
          key: "FlatModifier",
          selector: "str",
          value: 10,
          bonusType: "untyped",
          deferred: true,
          label: "Illegal Deferred Strength Cycle",
          sourceTag: "cycle-attempt",
        },
      ],
    }));

    expect(prepared.stage1.stage).toBe(1);
    expect(prepared.stage2.stage).toBe(2);
    expect(prepared.stage3.stage).toBe(3);
    expect(prepared.stage4.stage).toBe(4);

    // Stage 2 ability totals and mods are frozen before Stage 3
    expect(Object.isFrozen(prepared.stage2.abilityTotals)).toBe(true);
    expect(Object.isFrozen(prepared.stage2.abilityMods)).toBe(true);
    expect(prepared.stage2.abilityTotals.str).toBe(20);
    expect(prepared.stage2.abilityMods.str).toBe(5);

    // Deferred ability mutation was blocked cleanly
    expect(prepared.stage3.blockedAbilityCycleCount).toBe(1);
    expect(prepared.stage4.derived.diagnostics.blockedAbilityCycleCount).toBe(1);
  });

  it("preserves Long Arm and Lunge reach modifiers without clobbering natural reach (RE-005)", () => {
    const pipeline = createActorPreparationPipeline();

    const prepared = pipeline.prepare(baseInput({
      baseSize: "med",
      items: [
        {
          id: "buff-long-arm",
          name: "Long Arm",
          tag: "spell-long-arm",
          rules: [
            { key: "FlatModifier", selector: "reach", value: 5, bonusType: "untyped", label: "Long Arm" },
          ],
        },
        {
          id: "feat-lunge",
          name: "Lunge",
          tag: "feat-lunge",
          rules: [
            { key: "RollOption", domain: "all", option: "self:mode:lunge", toggleable: true },
            {
              key: "FlatModifier",
              selector: "reach",
              value: 5,
              bonusType: "untyped",
              label: "Lunge",
              predicate: ["self:mode:lunge"],
            },
            {
              key: "FlatModifier",
              selector: "ac",
              value: -2,
              bonusType: "penalty",
              label: "Lunge AC Penalty",
              predicate: ["self:mode:lunge"],
            },
          ],
        },
      ],
      rollOptionToggles: { "self:mode:lunge": true },
    }));

    // Medium base reach is 5 ft melee / 10 ft reach weapon; +5 Long Arm +5 Lunge => 15 ft / 20 ft
    expect(prepared.stage4.derived.reach.baseMelee).toBe(5);
    expect(prepared.stage4.derived.reach.modifier).toBe(10);
    expect(prepared.stage4.derived.reach.melee).toBe(15);
    expect(prepared.stage4.derived.reach.reachWeapon).toBe(20);
  });

  it("propagates negative AC penalties to CMD and Flat-Footed CMD (RE-006)", () => {
    const pipeline = createActorPreparationPipeline();

    // Baseline: BAB 5, Str 16 (+3), Dex 14 (+2), Medium => CMD 20, FF-CMD 18
    const baseline = pipeline.prepare(baseInput());
    expect(baseline.stage4.derived.cmd.total).toBe(20);
    expect(baseline.stage4.derived.cmd.flatFooted).toBe(18);

    // Add Blinded (-2 untyped AC) + Charge (-2 untyped AC) + Ring of Protection +2 (deflection) + Plate (+9 armor)
    const penalized = pipeline.prepare(baseInput({
      equippedArmors: [
        { id: "full-plate", name: "Full Plate", kind: "armor", baseAC: 9, enhAC: 0, maxDex: 1 },
      ],
      rules: [
        { key: "FlatModifier", selector: "ac", value: -2, bonusType: "untyped", sourceTag: "cond-blind", label: "Blinded" },
        { key: "FlatModifier", selector: "ac", value: -2, bonusType: "penalty", sourceTag: "mode-charge", label: "Charge" },
        { key: "FlatModifier", selector: "ac", value: 2, bonusType: "deflection", sourceTag: "ring-prot", label: "Ring of Protection +2" },
      ],
    }));

    // Armor (+9) does NOT apply to CMD; Deflection (+2) applies to CMD & FF-CMD; BOTH -2 penalties apply to CMD & FF-CMD!
    // CMD = 10 + 5 + 3 + 2 + 2 - 2 - 2 = 18; FF-CMD = 10 + 5 + 3 + 0 + 2 - 2 - 2 = 16
    expect(penalized.stage4.derived.cmd.total).toBe(18);
    expect(penalized.stage4.derived.cmd.flatFooted).toBe(16);
    // Normal AC = 10 + 1 (maxDex) + 9 (armor) + 2 (deflection) - 4 (penalties) = 18
    expect(penalized.stage4.derived.ac.normal).toBe(18);
  });

  it("clamps positive Dex and strips positive Dodge bonuses from AC and CMD when loseDexToAC is active (RE-015)", () => {
    const pipeline = createActorPreparationPipeline();

    const rules: PF1RuleElementSource[] = [
      { key: "FlatModifier", selector: "ac", value: 1, bonusType: "dodge", sourceTag: "feat-dodge", label: "Dodge" },
      { key: "FlatModifier", selector: "cmd", value: 2, bonusType: "dodge", sourceTag: "dodge-cmd", label: "CMD Dodge" },
      { key: "FlatModifier", selector: "ac", value: 2, bonusType: "deflection", sourceTag: "ring", label: "Ring +2" },
    ];

    const normal = pipeline.prepare(baseInput({
      baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 }, // Str +2, Dex +4
      bab: 5,
      rules,
      loseDexToAC: false,
    }));
    // Normal AC: 10 + 4(Dex) + 1(Dodge) + 2(Defl) = 17
    // Normal CMD: 10 + 5(BAB) + 2(Str) + 4(Dex) + 1(AC Dodge) + 2(CMD Dodge) + 2(Defl) = 26
    expect(normal.stage4.derived.ac.normal).toBe(17);
    expect(normal.stage4.derived.cmd.total).toBe(26);

    const denied = pipeline.prepare(baseInput({
      baseAbilities: { str: 14, dex: 18, con: 12, int: 10, wis: 10, cha: 10 },
      bab: 5,
      rules,
      loseDexToAC: true,
    }));
    // Denied AC: 10 + 0(clamped Dex) + 0(stripped Dodge) + 2(Defl) = 12
    // Denied CMD: 10 + 5(BAB) + 2(Str) + 0(clamped Dex) + 0(stripped Dodge) + 2(Defl) = 19
    expect(denied.stage4.derived.ac.normal).toBe(12);
    expect(denied.stage4.derived.ac.touch).toBe(12);
    expect(denied.stage4.derived.cmd.total).toBe(19);
    expect(denied.stage4.derived.cmd.appliedDexMod).toBe(0);
  });

  it("enforces Sidestep Secret max-Dex armor cap while allowing Nature's Whispers to ignore it", () => {
    const pipeline = createActorPreparationPipeline();

    const fullPlate = [
      { id: "plate", name: "Full Plate", kind: "armor" as const, baseAC: 9, enhAC: 0, maxDex: 1 },
    ];

    // Oracle with Dex 10 (+0), Cha 22 (+6), wearing Full Plate (maxDex +1)
    const sidestepSecret = pipeline.prepare(baseInput({
      baseAbilities: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 22 },
      baseSaves: { fort: 2, ref: 2, will: 5 },
      equippedArmors: fullPlate,
      rules: [
        {
          key: "StatReplacement",
          label: "Sidestep Secret (AC)",
          target: "ac:dex",
          replacesAbility: "dex",
          withAbility: "cha",
          mode: "replace",
          respectsArmorMaxDex: true,
        },
        {
          key: "StatReplacement",
          label: "Sidestep Secret (Ref)",
          target: "save:ref",
          replacesAbility: "dex",
          withAbility: "cha",
          mode: "replace",
        },
      ],
    }));

    // AC uses Cha (+6), capped to armor maxDex (+1) => 10 + 9 (armor) + 1 (capped Cha) = 20
    expect(sidestepSecret.stage4.derived.ac.ability).toBe("cha");
    expect(sidestepSecret.stage4.derived.ac.appliedAbilityMod).toBe(1);
    expect(sidestepSecret.stage4.derived.ac.maxDexCap).toBe(1);
    expect(sidestepSecret.stage4.derived.ac.normal).toBe(20);
    // Reflex save gets full uncapped Cha (+6): base 2 + 6 = 8
    expect(sidestepSecret.stage4.derived.saves.ref).toBe(8);

    // Nature's Whispers (respectsArmorMaxDex: false) gets full +6 Cha to AC even in Full Plate
    const naturesWhispers = pipeline.prepare(baseInput({
      baseAbilities: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 22 },
      equippedArmors: fullPlate,
      rules: [
        {
          key: "StatReplacement",
          label: "Nature's Whispers (AC)",
          target: "ac:dex",
          replacesAbility: "dex",
          withAbility: "cha",
          mode: "replace",
          respectsArmorMaxDex: false,
        },
      ],
    }));
    expect(naturesWhispers.stage4.derived.ac.appliedAbilityMod).toBe(6);
    expect(naturesWhispers.stage4.derived.ac.normal).toBe(25);
  });

  it("prevents multi-armor max(base)+max(enh) mixing (RE-025)", () => {
    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare(baseInput({
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      equippedArmors: [
        { id: "full-plate", name: "Full Plate", kind: "armor", baseAC: 9, enhAC: 0, maxDex: 1 },
        { id: "padded-5", name: "+5 Padded Armor", kind: "armor", baseAC: 1, enhAC: 5, maxDex: 8 },
      ],
    }));

    // Full Plate total 9 beats +5 Padded Armor total 6 -> AC = 10 + 9 = 19 (NOT 10 + 9 + 5 = 24!)
    expect(prepared.stage4.derived.ac.normal).toBe(19);
  });

  it("detects ArchetypeReplace conflicts and resolves Cave Druid Wild Shape delay cleanly", () => {
    const pipeline = createActorPreparationPipeline();

    const baseDruidFeatures = [
      { classTag: "druid", featureTag: "woodland_stride", minLevel: 2 },
      { classTag: "druid", featureTag: "wild_shape", minLevel: 4 },
      { classTag: "druid", featureTag: "trackless_step", minLevel: 3 },
    ];

    // Conflicting archetypes: both replace/alter wild_shape
    const conflicting = pipeline.prepare(baseInput({
      classes: { druid: 5 },
      level: 5,
      baseClassFeatures: baseDruidFeatures,
      rules: [
        {
          key: "ArchetypeReplace",
          sourceTag: "cave-druid",
          baseClassTag: "druid",
          replaces: [{ featureTag: "woodland_stride" }],
          alters: [{ featureTag: "wild_shape", delayToLevel: 6 }],
          adds: [{ uuid: "Compendium.pf1.class-abilities.Item.tunnel-runner", featureTag: "tunnel_runner", level: 2 }],
        },
        {
          key: "ArchetypeReplace",
          sourceTag: "blight-druid",
          baseClassTag: "druid",
          replaces: [{ featureTag: "wild_shape" }],
          alters: [],
          adds: [],
        },
      ],
    }));

    expect(conflicting.stage1.archetypeConflicts).toHaveLength(1);
    expect(conflicting.stage1.archetypeConflicts[0]!.featureTag).toBe("wild_shape");
    expect(conflicting.stage1.archetypeConflicts[0]!.reason).toBe("overlap-replace-alter");

    // Cave Druid alone at Level 5: wild_shape delayed to Level 6 -> absent at L5, present at L6
    const caveL5 = pipeline.prepare(baseInput({
      classes: { druid: 5 },
      level: 5,
      baseClassFeatures: baseDruidFeatures,
      rules: [
        {
          key: "ArchetypeReplace",
          sourceTag: "cave-druid",
          baseClassTag: "druid",
          replaces: [{ featureTag: "woodland_stride" }],
          alters: [{ featureTag: "wild_shape", delayToLevel: 6 }],
          adds: [{ uuid: "Compendium.pf1.class-abilities.Item.tunnel-runner", featureTag: "tunnel_runner", level: 2 }],
        },
      ],
    }));
    expect(caveL5.stage1.archetypeConflicts).toHaveLength(0);
    expect(caveL5.stage1.activeOptions.has("self:feature:wild_shape")).toBe(false);
    expect(caveL5.stage1.activeOptions.has("self:feature:woodland_stride")).toBe(false);
    expect(caveL5.stage1.activeOptions.has("self:feature:tunnel_runner")).toBe(true);

    const caveL6 = pipeline.prepare(baseInput({
      classes: { druid: 6 },
      level: 6,
      baseClassFeatures: baseDruidFeatures,
      rules: [
        {
          key: "ArchetypeReplace",
          sourceTag: "cave-druid",
          baseClassTag: "druid",
          replaces: [{ featureTag: "woodland_stride" }],
          alters: [{ featureTag: "wild_shape", delayToLevel: 6 }],
          adds: [],
        },
      ],
    }));
    expect(caveL6.stage1.activeOptions.has("self:feature:wild_shape")).toBe(true);
  });

  it("applies PolymorphForm gear-melding, wild armor preservation, and Enlarge Person suppression", () => {
    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare(baseInput({
      baseAbilities: { str: 14, dex: 12, con: 12, int: 10, wis: 14, cha: 10 },
      baseSize: "med",
      equippedArmors: [
        { id: "normal-armor", name: "Breastplate", kind: "armor", baseAC: 6, enhAC: 0, maxDex: 3, hasWildEnchant: false },
        { id: "wild-armor", name: "Wild Hide Armor", kind: "armor", baseAC: 4, enhAC: 1, maxDex: 4, hasWildEnchant: true },
      ],
      items: [
        {
          id: "enlarge-person",
          name: "Enlarge Person",
          isSizeSpell: true,
          rules: [
            { key: "FlatModifier", selector: "str", value: 2, bonusType: "size", label: "Enlarge Str" },
          ],
        },
        {
          id: "beast-shape-2",
          name: "Beast Shape II (Dire Tiger)",
          rules: [
            {
              key: "PolymorphForm",
              subschoolTag: "beast-shape",
              formName: "Dire Tiger",
              targetSize: "lg",
              abilityBonuses: {
                str: { value: 4, bonusType: "size" },
                dex: { value: -2, bonusType: "size" },
              },
              naturalArmorBonus: 4,
              reachFt: 10,
              meldGearPolicy: "meld-all-non-constant",
              respectsWildArmorEnchant: true,
              suppressNonPolymorphSizeSpells: true,
            },
          ],
        },
      ],
    }));

    expect(prepared.stage2.size).toBe("lg");
    expect(prepared.stage2.meldedItemIds.has("normal-armor")).toBe(true);
    expect(prepared.stage2.meldedItemIds.has("wild-armor")).toBe(false);
    expect(prepared.stage2.suppressedSizeSpells).toBe(true);
    // Str = 14 + 4 (Beast Shape) = 18 (Enlarge Person suppressed!)
    expect(prepared.stage2.abilityTotals.str).toBe(18);
    // AC = 10 - 1 (Large) + 0 (Dex 10) + 5 (Wild Hide +1) + 4 (Polymorph NA) = 18
    expect(prepared.stage4.derived.ac.normal).toBe(18);
  });

  it("enforces order-independent stacking, double-ability guard, and Barkskin/Amulet shadowing", () => {
    const pipeline = createActorPreparationPipeline();
    const rulesA: PF1RuleElementSource[] = [
      { key: "FlatModifier", selector: "ac", value: 3, bonusType: "naturalArmor", sourceTag: "race-na", label: "Racial NA" },
      { key: "FlatModifier", selector: "ac", value: 4, bonusType: "naturalArmorEnhancement", sourceTag: "barkskin", label: "Barkskin" },
      { key: "FlatModifier", selector: "ac", value: 2, bonusType: "naturalArmorEnhancement", sourceTag: "amulet-na", label: "Amulet of NA +2" },
      // Double untyped Cha to AC (Paizo FAQ #v5748eaic9sgk) -> only max applies
      { key: "FlatModifier", selector: "ac", value: "@abilities.cha.mod", bonusType: "untyped", abilitySource: "cha", abilityDerivation: "untypedAbilityMod", sourceTag: "scaled-fist", label: "Scaled Fist AC" },
      { key: "FlatModifier", selector: "ac", value: "@abilities.cha.mod", bonusType: "untyped", abilitySource: "cha", abilityDerivation: "untypedAbilityMod", sourceTag: "water-dancer", label: "Water Dancer AC" },
      // Typed Smite Evil deflection AC derived from Cha -> stacks legally!
      { key: "FlatModifier", selector: "ac", value: "@abilities.cha.mod", bonusType: "deflection", abilitySource: "cha", abilityDerivation: "typedFromAbility", sourceTag: "smite-evil", label: "Smite Evil AC" },
      // Order-independent morale bonus + morale penalty (RE-003)
      { key: "FlatModifier", selector: "attack", value: 2, bonusType: "morale", sourceTag: "heroism", label: "Heroism" },
      { key: "FlatModifier", selector: "attack", value: -2, bonusType: "morale", sourceTag: "crushing-despair", label: "Crushing Despair" },
    ];

    const forward = pipeline.prepare(baseInput({
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 18 }, // Cha +4
      bab: 5,
      rules: rulesA,
    }));
    const reversed = pipeline.prepare(baseInput({
      baseAbilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 18 },
      bab: 5,
      rules: [...rulesA].reverse(),
    }));

    // Order independence across reversed rules!
    expect(forward.stage4.derived.ac.normal).toBe(reversed.stage4.derived.ac.normal);
    expect(forward.stage4.derived.attack.melee).toBe(reversed.stage4.derived.attack.melee);

    // AC = 10 + 3 (racial NA) + 4 (Barkskin, shadows Amulet +2) + 4 (1x untyped Cha, shadows duplicate) + 4 (Smite deflection Cha) = 25
    expect(forward.stage4.derived.ac.normal).toBe(25);
    // Attack = 5 (BAB) + 2 (Heroism) - 2 (Crushing Despair) = 5 (order-independent!)
    expect(forward.stage4.derived.attack.melee).toBe(5);

    const reasons = new Set(forward.stage3.shadowed.map((d) => d.reason));
    expect(reasons.has("non-stacking-type")).toBe(true);
    expect(reasons.has("same-ability-untyped")).toBe(true);
  });

  it("evaluates Stage 5 situational predicates without mutating prepared actor state", () => {
    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare(baseInput({
      baseAbilities: { str: 18, dex: 14, con: 14, int: 10, wis: 10, cha: 16 }, // Str +4, Cha +3
      bab: 8,
      rules: [
        {
          key: "FlatModifier",
          selector: "melee-attack",
          value: 2,
          bonusType: "circumstance",
          sourceTag: "flanking",
          label: "Flanking",
          predicate: ["attack:flanking"],
        },
        {
          key: "FlatModifier",
          selector: "melee-attack",
          value: "@abilities.cha.mod",
          bonusType: "untyped",
          sourceTag: "smite-attack",
          label: "Smite Evil Attack",
          predicate: ["target:alignment:evil"],
        },
        {
          key: "FlatModifier",
          selector: "melee-attack",
          value: "-(1 + floor(@attributes.bab.total / 4))",
          bonusType: "penalty",
          sourceTag: "power-attack-pen",
          label: "Power Attack Penalty",
          predicate: ["self:mode:power-attack"],
        },
        {
          key: "FlatModifier",
          selector: "melee-damage",
          value: "(1 + floor(@attributes.bab.total / 4)) * 3",
          bonusType: "untyped",
          sourceTag: "power-attack-dmg",
          label: "Power Attack 2H Damage",
          predicate: ["self:mode:power-attack"],
        },
      ],
    }));

    const optionsBefore = [...prepared.stage4.rollContext.options];
    const passiveAtkMod = prepared.stage3.totals.get("melee-attack") ?? 0;
    const passiveDmgMod = prepared.stage3.totals.get("melee-damage") ?? 0;
    expect(passiveAtkMod).toBe(0);
    expect(passiveDmgMod).toBe(0);

    // Stage 5 Roll 1: Flanking + Evil Target + Power Attack
    const atkRes = evaluateRollContext(prepared, "melee-attack", [
      "attack:flanking",
      "target:alignment:evil",
      "self:mode:power-attack",
    ]);
    // +2 (flanking) +3 (Smite Cha) -3 (Power Attack @ BAB 8) = +2
    expect(atkRes.domainTotal).toBe(2);
    expect(atkRes.domainDelta).toBe(2);

    const dmgRes = evaluateRollContext(prepared, "melee-damage", [
      "attack:flanking",
      "target:alignment:evil",
      "self:mode:power-attack",
    ]);
    // (1 + floor(8/4)) * 3 = +9
    expect(dmgRes.domainTotal).toBe(9);
    expect(dmgRes.domainDelta).toBe(9);

    // Stage 5 Roll 2: Plain neutral target, no flanking, no Power Attack
    const plainRes = evaluateRollContext(prepared, "melee-attack", []);
    expect(plainRes.domainTotal).toBe(0);

    // Verify ZERO mutation of prepared Stage 3 / Stage 4 state!
    expect([...prepared.stage4.rollContext.options]).toEqual(optionsBefore);
    expect(prepared.stage4.rollContext.options.has("attack:flanking")).toBe(false);
    expect(prepared.stage4.rollContext.options.has("target:alignment:evil")).toBe(false);
    expect(prepared.stage4.rollContext.options.has("self:mode:power-attack")).toBe(false);
    expect(prepared.stage3.totals.get("melee-attack") ?? 0).toBe(0);
    expect(prepared.stage3.totals.get("melee-damage") ?? 0).toBe(0);
  });

  it("enforces Inherent +5 ability cap, hierarchical all-saves shadowing, ChoiceSet->GrantItem, and Stage 5 ActionTrigger", () => {
    const pipeline = createActorPreparationPipeline();
    const prepared = pipeline.prepare(baseInput({
      baseAbilities: { str: 14, dex: 10, con: 12, int: 10, wis: 10, cha: 18 },
      baseSaves: { fort: 4, ref: 2, will: 2 },
      level: 10,
      storedChoices: { combatStyle: "power-attack" },
      rules: [
        // Inherent +7 Str must clamp to +5
        { key: "FlatModifier", selector: "str", value: 7, bonusType: "inherent", sourceTag: "wish-str", label: "Wish +7" },
        // Cloak of Resistance +5 (all-saves) shadows Resistance +1 (fort)
        { key: "FlatModifier", selector: "all-saves", value: 5, bonusType: "resistance", sourceTag: "cloak-5", label: "Cloak +5" },
        { key: "FlatModifier", selector: "fort", value: 1, bonusType: "resistance", sourceTag: "resistance-cantrip", label: "Resistance" },
        // Noble Scion: Cha replaces Dex on Init (no double Dex+Cha)
        { key: "StatReplacement", target: "init", replacesAbility: "dex", withAbility: "cha", mode: "replace", label: "Noble Scion of War" },
        // ChoiceSet + templated GrantItem
        {
          key: "ChoiceSet",
          flag: "combatStyle",
          prompt: "Choose Bonus Feat",
          choices: [{ value: "power-attack", label: "Power Attack" }],
          rollOptionPrefix: "self:style",
        },
        {
          key: "GrantItem",
          uuid: "Compendium.pf1.feats.Item.{item|flags.pf1.choices.combatStyle}",
          minLevel: 2,
          trackAsBonusFeat: true,
        },
        // Stage 5 Swashbuckler Parry ActionTrigger
        {
          key: "ActionTrigger",
          label: "Opportune Parry",
          event: "on-attack-roll",
          actionCost: "immediate",
          weaponPreconditions: { meleeOnly: true, handedness: ["light", "1h"], damageTypes: ["piercing"] },
          resourceCost: { poolTag: "panache", amount: 1 },
          outcome: { kind: "prompt-reaction", promptLabel: "Parry", opposedRoll: "attack", onSuccess: "negate" },
        },
      ],
    }));

    // Str = 14 + 5 (capped inherent) = 19
    expect(prepared.stage2.abilityTotals.str).toBe(19);
    expect(prepared.stage3.shadowed.some((d) => d.reason === "inherent-cap")).toBe(true);

    // Fort = 4 (base) + 1 (Con) + 5 (Cloak; Resistance +1 shadowed) = 10
    expect(prepared.stage4.derived.saves.fort).toBe(10);
    expect(
      prepared.stage3.shadowed.some((d) => d.target === "fort" && d.sourceTag === "resistance-cantrip"),
    ).toBe(true);

    // Init = +4 (Cha replacing Dex 0)
    expect(prepared.stage4.derived.init).toBe(4);

    // ChoiceSet & templated GrantItem resolved cleanly
    expect(prepared.stage1.activeOptions.has("self:style:power-attack")).toBe(true);
    expect(prepared.stage1.grantedItems).toHaveLength(1);
    expect(prepared.stage1.grantedItems[0]!.uuid).toBe("Compendium.pf1.feats.Item.power-attack");
    expect(prepared.stage1.grantedItems[0]!.skippedReason).toBeNull();

    // Stage 5 ActionTrigger: Rapier fires, Longbow does not
    const rapierParry = evaluateRollContext(prepared, "attack", {
      event: "on-attack-roll",
      weapon: { isMelee: true, handedness: "1h", damageTypes: ["piercing"] },
      resourcePools: { panache: 2 },
    });
    expect(rapierParry.actionTriggers).toHaveLength(1);

    const bowParry = evaluateRollContext(prepared, "attack", {
      event: "on-attack-roll",
      weapon: { isMelee: false, handedness: "2h", damageTypes: ["piercing"] },
      resourcePools: { panache: 2 },
    });
    expect(bowParry.actionTriggers).toHaveLength(0);
  });

  it("satisfies algebraic commutativity across random permutations of typed bonuses and penalties", () => {
    const entryArb: fc.Arbitrary<LedgerModifierEntry> = fc.record({
      target: fc.constantFrom("ac", "fort", "all-saves", "attack", "melee-attack", "cmd"),
      value: fc.integer({ min: -5, max: 8 }).filter((v) => v !== 0),
      bonusType: fc.constantFrom<PF1BonusType>(...PF1_BONUS_TYPES),
      sourceTag: fc.constantFrom("src-a", "src-b", "src-c", "src-d", "src-e"),
      sourceLabel: fc.constantFrom("Source A", "Source B", "Source C"),
    });

    assertFuzz(
      fc.property(fc.array(entryArb, { minLength: 2, maxLength: 18 }), (entries) => {
        const l1 = new RulesBonusLedger();
        l1.addAll(entries);
        const r1 = l1.resolve();

        const l2 = new RulesBonusLedger();
        l2.addAll([...entries].reverse());
        const r2 = l2.resolve();

        expect([...r1.totals.entries()]).toEqual([...r2.totals.entries()]);
      }),
      { baseRuns: 100, fileHint: "tests/rules/pipeline.test.ts" },
    );
  });
});
