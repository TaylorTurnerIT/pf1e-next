import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { transform as lightningTransform } from "lightningcss";
import { describe, expect, it } from "vitest";

import { BonusLedger, resolveBonusLedger } from "../../module/engine/bonus-ledger";
import type { PF1RuleElementSource, RollContext, RulesetVariant } from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  type ActorItemInput,
  type ActorPipelineInput,
  type PreparedActorState,
} from "../../module/rules/pipeline";
import {
  MODIFIER_POPOVER_TEMPLATE,
  buildModifierBreakdownView,
  closeModifierPopover,
  createModifierPopoverState,
  openModifierPopover,
  toggleModifierPopover,
} from "../../module/ux-next/components/modifier-popover";
import {
  ROLL_OPTIONS_DOCK_TEMPLATE,
  applyToggleUpdate,
  buildCharacterScopedToggles,
  buildRollOptionsDockViewModel,
  type OwnedStanceItem,
} from "../../module/ux-next/sheets/roll-options-dock";

function emptyContext(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

function makePowerAttackItem(): ActorItemInput {
  return {
    id: "feat-power-attack",
    name: "Power Attack",
    tag: "feat:power_attack",
    type: "feat",
    enabled: true,
    rules: [
      {
        key: "RollOption",
        domain: "melee-attack",
        option: "self:mode:power-attack",
        label: "Power Attack",
        toggleable: true,
        defaultValue: false,
        placement: "combat-dock",
        actionCost: "free",
      },
      {
        key: "FlatModifier",
        selector: "melee-attack",
        value: "-(1 + floor(@attributes.bab.total / 4))",
        bonusType: "penalty",
        sourceTag: "feat:power-attack:atk",
        label: "Power Attack",
        predicate: ["self:mode:power-attack"],
      },
      {
        key: "FlatModifier",
        selector: "melee-damage",
        value: "(1 + floor(@attributes.bab.total / 4)) * 2",
        bonusType: "untyped",
        sourceTag: "feat:power-attack:dmg",
        label: "Power Attack",
        predicate: ["self:mode:power-attack"],
      },
    ],
  };
}

function makeSmiteEvilItem(): ActorItemInput {
  return {
    id: "class-smite-evil",
    name: "Smite Evil",
    tag: "smite_evil",
    type: "feat",
    enabled: true,
    rules: [
      {
        key: "RollOption",
        domain: "all",
        option: "self:mode:smite-evil",
        label: "Smite Evil",
        toggleable: true,
        defaultValue: false,
        placement: "combat-dock",
        actionCost: "swift",
      },
      {
        key: "FlatModifier",
        selector: "melee-attack",
        value: "@abilities.cha.mod",
        bonusType: "untyped",
        sourceTag: "class:paladin:smite-evil:atk",
        label: "Smite Evil",
        predicate: ["self:mode:smite-evil"],
      },
      {
        key: "FlatModifier",
        selector: "melee-damage",
        value: "@classes.paladin.level",
        bonusType: "untyped",
        sourceTag: "class:paladin:smite-evil:dmg",
        label: "Smite Evil",
        predicate: ["self:mode:smite-evil"],
      },
      {
        key: "FlatModifier",
        selector: "ac",
        value: "@abilities.cha.mod",
        bonusType: "deflection",
        sourceTag: "class:paladin:smite-evil:ac",
        label: "Smite Evil",
        abilitySource: "cha",
        abilityDerivation: "typedFromAbility",
        predicate: ["self:mode:smite-evil"],
      },
    ],
  };
}

function buildWizard12(rulesetVariant: RulesetVariant = "paizo_1pp"): {
  prepared: PreparedActorState;
  items: ActorItemInput[];
} {
  const items: ActorItemInput[] = [
    {
      id: "feat-spell-focus-conj",
      name: "Spell Focus (Conjuration)",
      tag: "feat:spell_focus",
      type: "feat",
      enabled: true,
      rules: [],
    },
    {
      id: "feat-quicken-spell",
      name: "Quicken Spell",
      tag: "feat:quicken_spell",
      type: "feat",
      enabled: true,
      rules: [
        {
          key: "MetamagicModifier",
          metamagicId: "quicken",
          slotLevelAdjust: 4,
          spontaneousCastingTime: "swift",
          effects: {},
        },
      ],
    },
    {
      id: "item-cloak-3",
      name: "Cloak of Resistance +3",
      tag: "item:cloak_res_3",
      type: "equipment",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "all-saves",
          value: 3,
          bonusType: "resistance",
          sourceTag: "item:cloak_res_3",
          label: "Cloak of Resistance +3",
        },
      ],
    },
  ];

  const pipeline = createActorPreparationPipeline();
  const prepared = pipeline.prepare({
    actorId: "wizard-12",
    rulesetVariant,
    rules: [],
    baseRollContext: emptyContext(),
    items,
    baseAbilities: { str: 8, dex: 14, con: 14, int: 24, wis: 12, cha: 10 },
    level: 12,
    bab: 6,
    baseSaves: { fort: 4, ref: 4, will: 8 },
    classes: { wizard: 12 },
  });

  return { prepared, items };
}

function buildPaladin12(rulesetVariant: RulesetVariant = "paizo_1pp"): {
  prepared: PreparedActorState;
  items: ActorItemInput[];
} {
  const items: ActorItemInput[] = [
    makeSmiteEvilItem(),
    makePowerAttackItem(),
    {
      id: "class-divine-grace",
      name: "Divine Grace",
      tag: "divine_grace",
      type: "feat",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "all-saves",
          value: "@abilities.cha.mod",
          bonusType: "untyped",
          sourceTag: "class:paladin:divine-grace",
          label: "Divine Grace",
        },
      ],
    },
    {
      id: "item-flanking-hook",
      name: "Tactical Flanking",
      tag: "rule:flanking",
      type: "feat",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "melee-attack",
          value: 2,
          bonusType: "circumstance",
          sourceTag: "tactical:flanking",
          label: "Flanking",
          predicate: ["attack:flanking"],
        },
      ],
    },
  ];

  const pipeline = createActorPreparationPipeline();
  const prepared = pipeline.prepare({
    actorId: "paladin-12",
    rulesetVariant,
    rules: [],
    baseRollContext: emptyContext(),
    items,
    baseAbilities: { str: 20, dex: 12, con: 14, int: 10, wis: 10, cha: 18 },
    level: 12,
    bab: 12,
    baseSaves: { fort: 8, ref: 4, will: 8 },
    classes: { paladin: 12 },
    equippedArmors: [
      { id: "full-plate-3", name: "+3 Full Plate", kind: "armor", baseAC: 9, enhAC: 3, maxDex: 1 },
    ],
  });

  return { prepared, items };
}

describe("Phase 1-2: Character-Scoped Stance Bar (Roll Options Dock)", () => {
  it("Wizard 12 sees 0 melee stance toggles and 0 top-bar bloat by default (1PP & EitR)", () => {
    const { prepared: wiz1pp, items: wiz1ppItems } = buildWizard12("paizo_1pp");
    const toggles1pp = buildCharacterScopedToggles(wiz1pp, wiz1ppItems, "paizo_1pp");

    const meleeStances1pp = toggles1pp.filter((t) => t.category === "melee-stance");
    const topBar1pp = toggles1pp.filter((t) => t.showInTopBar);
    const situational1pp = toggles1pp.filter((t) => t.group === "tactical-situation");

    expect(meleeStances1pp).toHaveLength(0);
    expect(topBar1pp).toHaveLength(0);
    expect(toggles1pp.some((t) => t.label === "Power Attack")).toBe(false);
    expect(toggles1pp.some((t) => t.label === "Rage")).toBe(false);
    expect(toggles1pp.some((t) => t.label === "Smite Evil")).toBe(false);
    expect(toggles1pp.some((t) => t.label === "Studied Target")).toBe(false);

    // Universal situational states live strictly inside the compact situational menu when inactive
    expect(situational1pp.map((t) => t.label)).toEqual(["Flanking", "Charge", "Cover"]);
    expect(situational1pp.every((t) => t.surface === "situational-menu" && !t.showInTopBar)).toBe(true);

    // Turning Cover ON promotes ONLY Cover to the top bar, leaving Flanking & Charge tucked away
    const withCover = buildCharacterScopedToggles(wiz1pp, wiz1ppItems, "paizo_1pp", {
      activeToggles: { "self:condition:cover": true },
    });
    expect(withCover.filter((t) => t.showInTopBar).map((t) => t.label)).toEqual(["Cover"]);

    // Even in EitR 2021 mode, a pure Wizard 12 with no melee feats/weapons sees 0 melee stances
    const { prepared: wizEitr, items: wizEitrItems } = buildWizard12("eitr_2021");
    const togglesEitr = buildCharacterScopedToggles(wizEitr, wizEitrItems, "eitr_2021");
    expect(togglesEitr.filter((t) => t.category === "melee-stance")).toHaveLength(0);
    expect(togglesEitr.filter((t) => t.showInTopBar)).toHaveLength(0);
  });

  it("Paladin 12 sees Smite Evil + Power Attack and 0 Rage / Studied Target", () => {
    const { prepared, items } = buildPaladin12("paizo_1pp");
    const toggles = buildCharacterScopedToggles(prepared, items, "paizo_1pp");
    const topBar = toggles.filter((t) => t.showInTopBar);

    expect(topBar.map((t) => t.label)).toEqual(["Power Attack", "Smite Evil"]);
    expect(toggles.some((t) => t.option === "self:mode:rage")).toBe(false);
    expect(toggles.some((t) => t.option === "self:mode:studied-target")).toBe(false);
    expect(toggles.some((t) => t.option === "self:mode:risky-strike")).toBe(false);
    expect(toggles.some((t) => t.option === "self:mode:combat-expertise")).toBe(false);

    // Fighter 12 without Smite Evil never sees Smite Evil
    const pipeline = createActorPreparationPipeline();
    const fighterItems: OwnedStanceItem[] = [makePowerAttackItem()];
    const fighter = pipeline.prepare({
      actorId: "fighter-12",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyContext(),
      items: fighterItems as ActorItemInput[],
      level: 12,
      bab: 12,
      classes: { fighter: 12 },
    });
    const fighterTopBar = buildCharacterScopedToggles(fighter, fighterItems, "paizo_1pp")
      .filter((t) => t.showInTopBar);
    expect(fighterTopBar.map((t) => t.label)).toEqual(["Power Attack"]);
    expect(fighterTopBar.some((t) => t.label === "Smite Evil")).toBe(false);

    // Template view model separates top-bar stances from collapsed situational menu cleanly
    const dockVm = buildRollOptionsDockViewModel(prepared, items, "paizo_1pp");
    expect(dockVm.hasTopBarToggles).toBe(true);
    expect(dockVm.topBarToggles.map((t) => t.label)).toEqual(["Power Attack", "Smite Evil"]);
    expect(dockVm.situationalToggles.map((t) => t.label)).toEqual(["Flanking", "Charge", "Cover"]);
    expect(dockVm.activeSituationalCount).toBe(0);
    expect(dockVm.situationalMenuOpen).toBe(false);
  });

  it("EitR 2021 mode automatically swaps Power Attack -> Risky Strike and Combat Expertise -> Defensive Stance", () => {
    const { prepared, items } = buildPaladin12("paizo_1pp");

    // Add Deadly Aim + Combat Expertise to verify consolidation & swap under EitR 2021
    const extendedItems: OwnedStanceItem[] = [
      ...items,
      { id: "feat-deadly-aim", name: "Deadly Aim", tag: "feat:deadly_aim", type: "feat", enabled: true },
      { id: "feat-combat-exp", name: "Combat Expertise", tag: "feat:combat_expertise", type: "feat", enabled: true },
    ];

    const toggles1pp = buildCharacterScopedToggles(prepared, extendedItems, "paizo_1pp")
      .filter((t) => t.showInTopBar);
    expect(toggles1pp.map((t) => t.label)).toEqual([
      "Combat Expertise",
      "Deadly Aim",
      "Power Attack",
      "Smite Evil",
    ]);

    const togglesEitr = buildCharacterScopedToggles(prepared, extendedItems, "eitr_2021")
      .filter((t) => t.showInTopBar);
    expect(togglesEitr.map((t) => t.label)).toEqual([
      "Defensive Stance",
      "Risky Strike",
      "Smite Evil",
    ]);
    expect(togglesEitr.some((t) => t.label === "Power Attack")).toBe(false);
    expect(togglesEitr.some((t) => t.label === "Deadly Aim")).toBe(false);
    expect(togglesEitr.some((t) => t.label === "Combat Expertise")).toBe(false);

    // Risky Strike deduplicates Power Attack + Deadly Aim and tracks bridged legacy options
    const risky = togglesEitr.find((t) => t.option === "self:mode:risky-strike");
    expect(risky).toBeDefined();
    expect(risky?.bridgedOptions).toContain("self:mode:power-attack");
    expect(risky?.bridgedOptions).toContain("self:mode:deadly-aim");

    // Toggling Risky Strike in EitR mode bridges legacy Power Attack rules cleanly in Stage 5
    const riskyOn = applyToggleUpdate(prepared, "self:mode:risky-strike", true, {
      domain: "melee-attack",
      rulesetVariant: "eitr_2021",
    });
    // BAB 12 => -(1 + floor(12/4)) = -4 attack, +8 damage
    expect(riskyOn.stage5.modifiers.get("melee-attack")).toBe(-4);
    expect(riskyOn.stage5.modifiers.get("melee-damage")).toBe(8);
    expect(riskyOn.preparedActor.stage4.derived.attack.melee).toBe(prepared.stage4.derived.attack.melee - 4);
    expect(riskyOn.preparedActor.stage4.derived.damage.melee).toBe(prepared.stage4.derived.damage.melee + 8);

    // Toggling Risky Strike OFF clears bridged Power Attack option cleanly back to baseline
    const riskyOff = applyToggleUpdate(riskyOn.preparedActor, "self:mode:risky-strike", false, {
      domain: "melee-attack",
      rulesetVariant: "eitr_2021",
    });
    expect(riskyOff.stage5.modifiers.get("melee-attack") ?? 0).toBe(0);
    expect(riskyOff.stage5.modifiers.get("melee-damage") ?? 0).toBe(0);
    expect(riskyOff.preparedActor.stage4.derived.attack.melee).toBe(prepared.stage4.derived.attack.melee);
    expect(riskyOff.preparedActor.stage4.derived.damage.melee).toBe(prepared.stage4.derived.damage.melee);
  });

  it("excludes disabled items, unowned items, and archetype-replaced class features", () => {
    const pipeline = createActorPreparationPipeline();
    const smiteItem = makeSmiteEvilItem();
    const paItem = makePowerAttackItem();
    const replacedActor = pipeline.prepare({
      actorId: "paladin-arch-12",
      rulesetVariant: "paizo_1pp",
      rules: [
        {
          key: "ArchetypeReplace",
          baseClassTag: "paladin",
          replaces: [{ featureTag: "smite_evil" }],
          alters: [],
          adds: [],
        },
      ],
      baseRollContext: emptyContext(),
      items: [smiteItem, paItem],
      baseClassFeatures: [
        { classTag: "paladin", featureTag: "smite_evil", minLevel: 1 },
      ],
      level: 12,
      bab: 12,
      classes: { paladin: 12 },
    });

    // Archetype replaced smite_evil => only Power Attack appears on the top bar
    const afterArch = buildCharacterScopedToggles(replacedActor, [smiteItem, paItem], "paizo_1pp")
      .filter((t) => t.showInTopBar);
    expect(afterArch.map((t) => t.label)).toEqual(["Power Attack"]);

    // Passing empty ownedItems leaks 0 item-backed stances
    const emptyOwned = buildCharacterScopedToggles(replacedActor, [], "paizo_1pp")
      .filter((t) => t.showInTopBar);
    expect(emptyOwned).toHaveLength(0);

    // Disabled item never appears
    const disabledOnly = buildCharacterScopedToggles(
      replacedActor,
      [{ ...paItem, enabled: false }],
      "paizo_1pp",
    ).filter((t) => t.showInTopBar);
    expect(disabledOnly).toHaveLength(0);
  });

  it("applyToggleUpdate updates Stage-5 output accurately, non-mutatingly, and in <2 ms", () => {
    const { prepared, items } = buildPaladin12("paizo_1pp");
    const baseAtk = prepared.stage4.derived.attack.melee;
    const baseDmg = prepared.stage4.derived.damage.melee;
    const baseAc = prepared.stage4.derived.ac.normal;

    // 1. Toggle Power Attack ON (-4 atk, +8 dmg at BAB 12)
    const paOn = applyToggleUpdate(prepared, "self:mode:power-attack", true, { domain: "melee-attack" });
    expect(paOn.stage5.modifiers.get("melee-attack")).toBe(-4);
    expect(paOn.stage5.modifiers.get("melee-damage")).toBe(8);
    expect(paOn.preparedActor.stage4.derived.attack.melee).toBe(baseAtk - 4);
    expect(paOn.preparedActor.stage4.derived.damage.melee).toBe(baseDmg + 8);

    // Original preparedActor must remain 100% unmutated
    expect(prepared.stage4.rollContext.options.has("self:mode:power-attack")).toBe(false);
    expect(prepared.stage4.derived.attack.melee).toBe(baseAtk);

    // 2. Chain Smite Evil ON (+4 Cha atk, +12 level dmg, +4 deflection AC)
    const paAndSmite = applyToggleUpdate(paOn.preparedActor, "self:mode:smite-evil", true, {
      domain: "melee-attack",
    });
    expect(paAndSmite.stage5.modifiers.get("melee-attack")).toBe(0); // -4 PA + 4 Cha
    expect(paAndSmite.stage5.modifiers.get("melee-damage")).toBe(20); // +8 PA + 12 Smite
    expect(paAndSmite.preparedActor.stage4.derived.ac.normal).toBe(baseAc + 4);

    // Re-building toggles reflects active state cleanly
    const activeToggles = buildCharacterScopedToggles(paAndSmite.preparedActor, items, "paizo_1pp")
      .filter((t) => t.active);
    expect(activeToggles.map((t) => t.label)).toEqual(["Power Attack", "Smite Evil"]);

    // 3. Chain Power Attack OFF -> returns exact Smite-only numbers with zero baseline drift
    const smiteOnly = applyToggleUpdate(paAndSmite.preparedActor, "self:mode:power-attack", false, {
      domain: "melee-attack",
    });
    expect(smiteOnly.preparedActor.stage4.derived.attack.melee).toBe(baseAtk + 4);
    expect(smiteOnly.preparedActor.stage4.derived.damage.melee).toBe(baseDmg + 12);
    expect(smiteOnly.preparedActor.stage4.derived.ac.normal).toBe(baseAc + 4);

    // 4. Chain Smite Evil OFF -> exact baseline restored
    const reset = applyToggleUpdate(smiteOnly.preparedActor, "self:mode:smite-evil", false);
    expect(reset.preparedActor.stage4.derived.attack.melee).toBe(baseAtk);
    expect(reset.preparedActor.stage4.derived.damage.melee).toBe(baseDmg);
    expect(reset.preparedActor.stage4.derived.ac.normal).toBe(baseAc);

    // 5. Mutual exclusivity: enabling Rage automatically disables Combat Expertise
    const pipeline = createActorPreparationPipeline();
    const barb = pipeline.prepare({
      actorId: "barb-12",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyContext(),
      level: 12,
      bab: 12,
      classes: { barbarian: 12 },
      items: [
        {
          id: "cls-rage",
          name: "Rage",
          tag: "rage",
          type: "feat",
          rules: [
            {
              key: "RollOption",
              domain: "all",
              option: "self:mode:rage",
              label: "Rage",
              toggleable: true,
              mutuallyExclusiveWith: ["self:mode:combat-expertise"],
            },
          ],
        },
        {
          id: "feat-ce",
          name: "Combat Expertise",
          tag: "feat:combat_expertise",
          type: "feat",
          rules: [
            {
              key: "RollOption",
              domain: "attack",
              option: "self:mode:combat-expertise",
              label: "Combat Expertise",
              toggleable: true,
              defaultValue: true,
            },
          ],
        },
      ],
    });
    expect(barb.stage4.rollContext.options.has("self:mode:combat-expertise")).toBe(true);
    const rageOn = applyToggleUpdate(barb, "self:mode:rage", true);
    expect(rageOn.disabledConflicts).toEqual(["self:mode:combat-expertise"]);
    expect(rageOn.activeOptions.has("self:mode:rage")).toBe(true);
    expect(rageOn.activeOptions.has("self:mode:combat-expertise")).toBe(false);

    // 6. Performance budget check: toggling Stage 5 updates in <2 ms even on a heavy actor
    const heavyItems: ActorItemInput[] = [makePowerAttackItem(), makeSmiteEvilItem()];
    for (let i = 0; i < 60; i += 1) {
      heavyItems.push({
        id: `buff-${i}`,
        name: `Buff ${i}`,
        type: "buff",
        rules: [
          {
            key: "FlatModifier",
            selector: i % 2 === 0 ? "ac" : "melee-attack",
            value: (i % 4) + 1,
            bonusType: i % 3 === 0 ? "morale" : "luck",
            sourceTag: `buff-${i}`,
            label: `Buff ${i}`,
            ...(i % 5 === 0 ? { predicate: ["attack:flanking"] } : {}),
          } as PF1RuleElementSource,
        ],
      });
    }
    const heavyInput: ActorPipelineInput = {
      actorId: "heavy-l15",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyContext(),
      items: heavyItems,
      baseAbilities: { str: 20, dex: 14, con: 16, int: 10, wis: 12, cha: 18 },
      level: 15,
      bab: 15,
      classes: { paladin: 15 },
    };
    const heavyPrepared = pipeline.prepare(heavyInput);

    // Warm up JIT thoroughly so cold parallel worker scheduling does not skew p95
    for (let w = 0; w < 25; w += 1) {
      applyToggleUpdate(heavyPrepared, "self:mode:power-attack", w % 2 === 0, { domain: "melee-attack" });
    }

    const iterations = 100;
    const samples: number[] = [];
    for (let r = 0; r < iterations; r += 1) {
      const t0 = performance.now();
      applyToggleUpdate(heavyPrepared, "self:mode:power-attack", r % 2 === 0, { domain: "melee-attack" });
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const meanMs = samples.reduce((acc, v) => acc + v, 0) / iterations;
    const p95Ms = samples[Math.floor(iterations * 0.95)]!;

    expect(meanMs).toBeLessThan(2);
    expect(p95Ms).toBeLessThan(2);
    console.info(
      `[PF1e-Next UX Benchmark] applyToggleUpdate (62 items): mean=${meanMs.toFixed(3)}ms p95=${p95Ms.toFixed(3)}ms`,
    );
  });
});

describe("Phase 1-2: On-Demand Click-to-Inspect Modifier Breakdown Popover", () => {
  it("separates applied, penalties, shadowed (Barkskin over Amulet), and rejected (Trap_118 FAQ) without cluttering default display", () => {
    const ledger = new BonusLedger([
      {
        target: "ac",
        bonusType: "armor",
        value: 9,
        sourceTag: "item:full_plate",
        sourceLabel: "Full Plate",
      },
      {
        target: "ac",
        bonusType: "naturalArmor",
        value: 4,
        sourceTag: "race:dragon",
        sourceLabel: "Racial Natural Armor",
      },
      {
        target: "ac",
        bonusType: "naturalArmorEnhancement",
        value: 5,
        sourceTag: "spell:barkskin",
        sourceLabel: "Barkskin",
      },
      {
        target: "ac",
        bonusType: "naturalArmorEnhancement",
        value: 2,
        sourceTag: "item:amulet_na_2",
        sourceLabel: "Amulet of Natural Armor +2",
      },
      // Trap_118: Paizo June 2013 FAQ illegal double untyped Cha to AC
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:scaled_fist",
        sourceLabel: "Scaled Fist AC Bonus",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "mystery:natures_whispers",
        sourceLabel: "Nature's Whispers",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "ac",
        bonusType: "penalty",
        value: -2,
        sourceTag: "mode:charge",
        sourceLabel: "Charge",
      },
      // Disabled entry should be omitted from minimal popover by default
      {
        target: "ac",
        bonusType: "deflection",
        value: 2,
        sourceTag: "spell:shield_of_faith",
        sourceLabel: "Shield of Faith",
        enabled: false,
      },
    ]);

    const res = ledger.resolve("ac");
    const view = buildModifierBreakdownView(res, "ac", { baseValue: 10, baseLabel: "Base" });

    // Base 10 + 9 (armor) + 4 (naturalArmor) + 5 (Barkskin) + 4 (1x untyped Cha) - 2 (Charge) = 30
    expect(view.total).toBe(30);
    expect(view.formattedTotal).toBe("30");
    expect(view.open).toBe(false);

    // Default sheet display contains ONLY clean final total — zero counts, warnings, or clutter!
    expect(view.defaultDisplay).toEqual({
      target: "ac",
      label: "Armor Class",
      total: 30,
      formattedTotal: "30",
    });
    expect(Object.keys(view.defaultDisplay).sort()).toEqual([
      "formattedTotal",
      "label",
      "target",
      "total",
    ]);

    // Winning positive bonuses
    expect(view.applied.map((r) => ({ label: r.label, value: r.value, kind: r.kind }))).toEqual([
      { label: "Scaled Fist AC Bonus", value: 4, kind: "bonus" },
      { label: "Barkskin", value: 5, kind: "bonus" },
      { label: "Racial Natural Armor", value: 4, kind: "bonus" },
      { label: "Full Plate", value: 9, kind: "bonus" },
    ]);

    // Explicit penalties separated cleanly
    expect(view.penalties).toHaveLength(1);
    expect(view.penalties[0]).toMatchObject({
      label: "Charge",
      value: -2,
      formattedValue: "-2",
      kind: "penalty",
      muted: false,
    });

    // Shadowed duplicate: Amulet of Natural Armor +2 muted under Barkskin +5
    expect(view.shadowed).toHaveLength(1);
    expect(view.shadowed[0]).toMatchObject({
      label: "Amulet of Natural Armor +2",
      value: 2,
      formattedValue: "+2",
      kind: "shadowed",
      muted: true,
      reason: "Superseded by Barkskin (+5 natural armor)",
      reasonCode: "non-stacking-type",
    });

    // Rejected Trap_118 FAQ double-ability-mod entry cleanly separated from shadowed
    expect(view.rejected).toHaveLength(1);
    expect(view.rejected[0]).toMatchObject({
      label: "Nature's Whispers",
      value: 4,
      formattedValue: "+4",
      kind: "rejected",
      muted: true,
      reason: "Does not stack with Scaled Fist AC Bonus (same ability modifier)",
      reasonCode: "same-ability-untyped",
    });

    // Combined suppressed list contains both shadowed & rejected, omitting disabled Shield of Faith
    expect(view.suppressed.map((r) => r.label)).toEqual([
      "Amulet of Natural Armor +2",
      "Nature's Whispers",
    ]);
    expect(view.suppressed.some((r) => r.label === "Shield of Faith")).toBe(false);
  });

  it("handles Touch AC, Flat-Footed AC, StatReplacement rejections, and direct BonusLedger input", () => {
    const ledger = new BonusLedger([
      { target: "ac", bonusType: "armor", value: 9, sourceTag: "item:full_plate", sourceLabel: "Full Plate" },
      { target: "ac", bonusType: "deflection", value: 2, sourceTag: "item:ring_prot", sourceLabel: "Ring of Protection +2" },
      { target: "ac", bonusType: "dodge", value: 1, sourceTag: "feat:dodge", sourceLabel: "Dodge" },
    ]);

    const touchView = buildModifierBreakdownView(ledger, "touch", { baseValue: 10 });
    expect(touchView.total).toBe(13);
    expect(touchView.applied.map((r) => r.label)).toEqual(["Dodge", "Ring of Protection +2"]);
    expect(touchView.rejected).toHaveLength(1);
    expect(touchView.rejected[0]).toMatchObject({
      label: "Full Plate",
      reason: "Does not apply to Touch AC",
      reasonCode: "ineligible-for-touch-ac",
    });

    const ffView = buildModifierBreakdownView(ledger, "flatFooted", { baseValue: 10 });
    expect(ffView.total).toBe(21);
    expect(ffView.rejected).toHaveLength(1);
    expect(ffView.rejected[0]).toMatchObject({
      label: "Dodge",
      reason: "Lost while Flat-Footed",
      reasonCode: "ineligible-for-flat-footed-ac",
    });

    // Trap_135 same-source deduplication & inherent +5 cap in shadowed diagnostics
    const capRes = resolveBonusLedger("str", [
      { target: "str", bonusType: "inherent", value: 7, sourceTag: "spell:wish", sourceLabel: "Wish" },
    ]);
    const capView = buildModifierBreakdownView(capRes, "str");
    expect(capView.total).toBe(5);
    expect(capView.shadowed[0]).toMatchObject({
      label: "Wish",
      reason: "Capped at +5 inherent bonus",
      reasonCode: "inherent-cap",
    });

    const sameSrcRes = resolveBonusLedger("cl", [
      { target: "cl", bonusType: "untyped", value: 1, sourceTag: "Orange Prism Ioun Stone #1", sourceLabel: "Orange Prism Ioun Stone" },
      { target: "cl", bonusType: "untyped", value: 1, sourceTag: "Orange Prism Ioun Stone #2", sourceLabel: "Orange Prism Ioun Stone" },
    ]);
    const sameSrcView = buildModifierBreakdownView(sameSrcRes, "cl");
    expect(sameSrcView.total).toBe(1);
    expect(sameSrcView.shadowed[0]).toMatchObject({
      reason: "Same source as Orange Prism Ioun Stone (+1)",
      reasonCode: "same-source",
    });

    const statRepRes = resolveBonusLedger("init", [
      {
        target: "init",
        bonusType: "untyped",
        value: 2,
        sourceTag: "ability:dex",
        sourceLabel: "Dexterity",
        abilitySource: "dex",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "init",
        bonusType: "untyped",
        value: 5,
        sourceTag: "feat:noble_scion_war",
        sourceLabel: "Noble Scion of War",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
        isStatReplacement: true,
        replacesAbility: "dex",
      },
    ]);
    const initView = buildModifierBreakdownView(statRepRes, "init");
    expect(initView.formattedTotal).toBe("+5");
    expect(initView.applied.map((r) => r.label)).toEqual(["Noble Scion of War"]);
    expect(initView.rejected[0]).toMatchObject({
      label: "Dexterity",
      reason: "Replaced by Noble Scion of War",
      reasonCode: "stat-replaced",
    });
  });

  it("enforces strict click-to-inspect disclosure: hover never opens the popover", () => {
    const res = resolveBonusLedger("fort", [
      { target: "fort", bonusType: "resistance", value: 4, sourceTag: "item:cloak", sourceLabel: "Cloak of Resistance +4" },
    ]);
    const view = buildModifierBreakdownView(res, "fort");

    const initial = createModifierPopoverState();
    expect(initial.open).toBe(false);

    // Hover MUST NOT open the popover
    const afterHover = openModifierPopover(initial, view, "hover");
    expect(afterHover.open).toBe(false);
    expect(afterHover.breakdown).toBeNull();

    const afterHoverToggle = toggleModifierPopover(initial, view, "hover");
    expect(afterHoverToggle.open).toBe(false);

    // Explicit click opens the popover
    const afterClick = toggleModifierPopover(initial, view, "click");
    expect(afterClick.open).toBe(true);
    expect(afterClick.target).toBe("fort");
    expect(afterClick.breakdown?.formattedTotal).toBe("+4");

    // Clicking the same target again closes it cleanly
    const afterSecondClick = toggleModifierPopover(afterClick, view, "click");
    expect(afterSecondClick.open).toBe(false);

    // Keyboard inspect opens and closeModifierPopover resets cleanly
    const afterKeyboard = openModifierPopover(afterSecondClick, view, "keyboard-inspect");
    expect(afterKeyboard.open).toBe(true);
    expect(closeModifierPopover().open).toBe(false);
  });

  it("ships clean Handlebars templates and valid dark/light @scope CSS with zero clutter", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const dockHbs = fs.readFileSync(path.join(root, "public/templates/actors/parts/roll-options-dock.hbs"), "utf8");
    const popoverHbs = fs.readFileSync(path.join(root, "public/templates/ux-next/modifier-popover.hbs"), "utf8");
    const uxCoreCss = fs.readFileSync(path.join(root, "css/next/ux-core.css"), "utf8");

    expect(ROLL_OPTIONS_DOCK_TEMPLATE).toBe("systems/pf1-next/templates/actors/parts/roll-options-dock.hbs");
    expect(MODIFIER_POPOVER_TEMPLATE).toBe("systems/pf1-next/templates/ux-next/modifier-popover.hbs");

    // Progressive Disclosure checks on templates: no tooltip clutter, no arbitrary counts, no debug timings
    expect(dockHbs).toContain('data-action="toggleRollOption"');
    expect(dockHbs).toContain("pf1-next-situational-menu");
    expect(dockHbs).not.toContain("data-tooltip");
    expect(dockHbs).not.toContain("bench-pressing");

    expect(popoverHbs).toContain('role="dialog"');
    expect(popoverHbs).toContain('data-action="closeModifierPopover"');
    expect(popoverHbs).toContain("pf1-next-mod-reason");
    expect(popoverHbs).not.toContain("data-tooltip");

    // Scoped dark/light CSS compiles cleanly with lightningcss for Foundry v14 targets
    expect(uxCoreCss).toContain("@scope (.theme-dark) to (.themed)");
    expect(uxCoreCss).toContain("@scope (.theme-light) to (.themed)");
    expect(uxCoreCss).toContain("@scope (.pf1-next-stance-dock)");
    expect(uxCoreCss).toContain("@scope (.pf1-next-modifier-popover)");

    const compiled = lightningTransform({
      filename: "css/next/ux-core.css",
      code: Buffer.from(uxCoreCss),
      minify: true,
      targets: { chrome: 146 << 16, firefox: 150 << 16 },
    });
    expect(compiled.code.byteLength).toBeGreaterThan(0);
  });
});
