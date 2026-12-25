import fs from "node:fs";
import path from "node:path";
import { transform as lightningTransform } from "lightningcss";
import { describe, expect, it } from "vitest";

import { BonusLedger } from "../../module/engine/bonus-ledger";
import type { RollContext } from "../../module/engine/types";
import {
  createActorPreparationPipeline,
  type ActorItemInput,
  type PreparedActorState,
} from "../../module/rules/pipeline";
import {
  FEATURED_METAMAGIC_CATALOG,
  METAMAGIC_DRAWER_APP_OPTIONS,
  METAMAGIC_DRAWER_TEMPLATE,
  applyMetamagicRod,
  applyMetamagicToggle,
  clearMetamagicOverlay,
  closeMetamagicDrawer,
  createMetamagicDrawerActionHandlers,
  createMetamagicDrawerState,
  openMetamagicDrawer,
  prepareMetamagicDrawerContext,
  recallSpellWithPearlOfPower,
  setHeightenTargetLevel,
  type MetamagicBaseSpell,
} from "../../module/ux-next/apps/metamagic-drawer";
import {
  BUILD_INSPECTOR_APP_OPTIONS,
  BUILD_INSPECTOR_TEMPLATE,
  INSPECTOR_PRIMARY_ROLES,
  closeBuildInspector,
  createBuildInspectorActionHandlers,
  createBuildInspectorState,
  openBuildInspector,
  prepareBuildInspectorContext,
  setBuildInspectorRole,
  toggleBuildInspectorSection,
} from "../../module/ux-next/apps/build-inspector";

function emptyContext(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

function makeFireball(overrides: Partial<MetamagicBaseSpell> = {}): MetamagicBaseSpell {
  return {
    id: "spell-fireball",
    name: "Fireball",
    baseLevel: 3,
    school: "Evocation",
    baseCastingTime: "standard",
    baseDc: 20,
    preparedMax: 2,
    preparedRemaining: 1,
    ...overrides,
  };
}

function buildPreparedWizard12(): PreparedActorState {
  const items: ActorItemInput[] = [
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
    {
      id: "item-mage-armor",
      name: "Mage Armor",
      tag: "spell:mage_armor",
      type: "buff",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "ac",
          value: 4,
          bonusType: "armor",
          sourceTag: "spell:mage_armor",
          label: "Mage Armor",
        },
      ],
    },
    {
      id: "item-ring-prot-3",
      name: "Ring of Protection +3",
      tag: "item:ring_prot_3",
      type: "equipment",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "ac",
          value: 3,
          bonusType: "deflection",
          sourceTag: "item:ring_prot_3",
          label: "Ring of Protection +3",
        },
      ],
    },
    {
      id: "item-amulet-na-3",
      name: "Amulet of Natural Armor +3",
      tag: "item:amulet_na_3",
      type: "equipment",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "ac",
          value: 3,
          bonusType: "naturalArmorEnhancement",
          sourceTag: "item:amulet_na_3",
          label: "Amulet of Natural Armor +3",
        },
      ],
    },
    {
      id: "feat-improved-init",
      name: "Improved Initiative",
      tag: "feat:improved_init",
      type: "feat",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "init",
          value: 4,
          bonusType: "untyped",
          sourceTag: "feat:improved_init",
          label: "Improved Initiative",
        },
      ],
    },
    {
      id: "trait-reactionary",
      name: "Reactionary",
      tag: "trait:reactionary",
      type: "feat",
      enabled: true,
      rules: [
        {
          key: "FlatModifier",
          selector: "init",
          value: 2,
          bonusType: "trait",
          sourceTag: "trait:reactionary",
          label: "Reactionary",
        },
      ],
    },
  ];

  const pipeline = createActorPreparationPipeline();
  return pipeline.prepare({
    actorId: "wizard-12",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: emptyContext(),
    items,
    baseAbilities: { str: 8, dex: 16, con: 14, int: 24, wis: 12, cha: 10 },
    level: 12,
    bab: 6,
    baseSaves: { fort: 6, ref: 4, will: 9 },
    classes: { wizard: 12 },
  });
}

describe("Phase 3-2: Spellbook Metamagic Drawer", () => {
  it("applies Empower + Magical Lineage on Fireball (net +1 slot, DC unchanged, zero item cloning)", () => {
    const fireball = makeFireball({ hasMagicalLineage: true });
    const haste: MetamagicBaseSpell = {
      id: "spell-haste",
      name: "Haste",
      baseLevel: 3,
      school: "Transmutation",
    };

    const initial = createMetamagicDrawerState({
      actorId: "wizard-12",
      casterType: "prepared",
      spells: [fireball, haste],
      selectedSpellId: fireball.id,
      ownedMetamagicFeats: ["Empower Spell", "Extend Spell", "Selective Spell"],
    });

    // Strictly opt-in by default; hover never opens the drawer
    expect(initial.open).toBe(false);
    expect(openMetamagicDrawer(initial, fireball.id, "hover").open).toBe(false);

    const opened = openMetamagicDrawer(initial, fireball.id, "click");
    expect(opened.open).toBe(true);

    const res = applyMetamagicToggle(opened, "Empower Spell", true);
    expect(res.accepted).toBe(true);
    expect(res.legal).toBe(true);
    expect(res.clonedSpellCount).toBe(0);

    // Base spell array is NEVER cloned or duplicated!
    expect(res.state.spells).toBe(opened.spells);
    expect(res.state.spells).toHaveLength(2);
    expect(res.state.spells[0]).toBe(fireball);

    // Fireball (3) + Empower (+2) - Magical Lineage (-1) = Level 4 slot (net +1)
    expect(res.resolution.rawMetamagicAdjustment).toBe(2);
    expect(res.resolution.effectiveReducerApplied).toBe(1);
    expect(res.resolution.effectiveSlotLevel).toBe(4);
    // CRB p. 113: Empower does NOT increase Save DC level
    expect(res.resolution.effectiveDcSpellLevel).toBe(3);

    const ctx = prepareMetamagicDrawerContext(res.state);
    expect(ctx.legal).toBe(true);
    expect(ctx.effectiveSlotLevel).toBe(4);
    expect(ctx.netSlotAdjustment).toBe(1);
    expect(ctx.netSlotAdjustmentLabel).toBe("+1");
    expect(ctx.effectiveDcSpellLevel).toBe(3);
    expect(ctx.spell?.effectiveDc).toBe(20);
    expect(ctx.reducers.map((r) => r.label)).toEqual(["Magical Lineage"]);
    // Character-scoped progressive disclosure: only 3 owned feats shown, never unowned catalog noise
    expect(ctx.featRows.map((f) => f.shortLabel)).toEqual(["Empower", "Extend", "Selective"]);
    expect(ctx.featRows.find((f) => f.key === "empower spell")?.active).toBe(true);
  });

  it("enforces reducer floor >= 0, Wayang <= 3rd cap, Spell Perfection, and Heighten DC scaling", () => {
    const shockingGrasp: MetamagicBaseSpell = {
      id: "spell-shocking-grasp",
      name: "Shocking Grasp",
      baseLevel: 1,
      baseDc: 18,
    };

    const floorState = createMetamagicDrawerState({
      actorId: "magus-10",
      spells: [shockingGrasp],
      ownedMetamagicFeats: ["Rime Spell", "Heighten Spell", "Empower Spell", "Quicken Spell"],
      magicalLineageSpells: ["Shocking Grasp"],
      wayangSpellhunterSpells: ["Shocking Grasp"],
    });

    // +1 (Rime) - 2 (Lineage + Wayang) MUST floor at base Level 1 (net +0, never Level 0!)
    const floored = applyMetamagicToggle(floorState, "Rime Spell", true);
    expect(floored.accepted).toBe(true);
    expect(floored.resolution.effectiveSlotLevel).toBe(1);
    expect(floored.resolution.reducerFloorHit).toBe(true);
    expect(prepareMetamagicDrawerContext(floored.state).netSlotAdjustment).toBe(0);

    const cleared = clearMetamagicOverlay(floored.state);
    expect(prepareMetamagicDrawerContext(cleared).hasActiveMetamagic).toBe(false);

    // Heighten Spell without reducers raises both effective slot level and Save DC level cleanly
    const greaseState = createMetamagicDrawerState({
      actorId: "wizard-12",
      spells: [{ id: "spell-grease", name: "Grease", baseLevel: 1, baseDc: 18 }],
      ownedMetamagicFeats: ["Heighten Spell"],
    });
    const heightenedPlain = setHeightenTargetLevel(greaseState, 5);
    expect(heightenedPlain.accepted).toBe(true);
    expect(heightenedPlain.resolution.effectiveSlotLevel).toBe(5);
    expect(heightenedPlain.resolution.effectiveDcSpellLevel).toBe(5);
    expect(prepareMetamagicDrawerContext(heightenedPlain.state).spell?.effectiveDc).toBe(22);

    // Wayang Spellhunter rejects spells above 3rd level (A_METAMAGIC_03)
    const coneOfCold: MetamagicBaseSpell = {
      id: "spell-cone-of-cold",
      name: "Cone of Cold",
      baseLevel: 5,
      hasWayangSpellhunter: true,
    };
    const wayangBad = createMetamagicDrawerState({
      actorId: "wizard-12",
      spells: [coneOfCold],
      ownedMetamagicFeats: ["Empower Spell"],
    });
    const wayangRes = applyMetamagicToggle(wayangBad, "Empower Spell", true);
    expect(wayangRes.accepted).toBe(false);
    expect(wayangRes.violations.some((v) => v.code === "WAYANG_LEVEL_CAP_EXCEEDED")).toBe(true);

    // Spell Perfection waives Quicken (+4) on Fireball and grants 2x feat bonus multiplier
    const perfectedState = createMetamagicDrawerState({
      actorId: "wizard-15",
      spells: [makeFireball()],
      ownedMetamagicFeats: ["Quicken Spell", "Empower Spell", "Maximize Spell"],
      spellPerfection: {
        spellName: "Fireball",
        spellcraftRanks: 15,
        ownedMetamagicFeats: ["Quicken Spell", "Empower Spell", "Maximize Spell"],
      },
    });
    const p1 = applyMetamagicToggle(perfectedState, "Quicken Spell", true);
    const p2 = applyMetamagicToggle(p1.state, "Empower Spell", true);
    expect(p2.accepted).toBe(true);
    expect(p2.resolution.spellPerfectionActive).toBe(true);
    expect(p2.resolution.spellPerfectionFreeFeat).toBe("quicken spell");
    expect(p2.resolution.effectiveSlotLevel).toBe(5); // 3 + 2 (Empower), Quicken free
    expect(p2.resolution.perfectionFeatBonusMultiplier).toBe(2);

    // Spell Perfection with unmet prerequisites (Spellcraft < 15 / < 3 feats) is rejected
    const badPerfection = createMetamagicDrawerState({
      actorId: "wizard-10",
      spells: [makeFireball()],
      ownedMetamagicFeats: ["Empower Spell"],
      spellPerfection: {
        spellName: "Fireball",
        spellcraftRanks: 10,
        ownedMetamagicFeats: ["Empower Spell"],
      },
    });
    const badPerfRes = applyMetamagicToggle(badPerfection, "Empower Spell", true);
    expect(badPerfRes.accepted).toBe(false);
    expect(badPerfRes.violations.some((v) => v.code === "SPELL_PERFECTION_PREREQS_UNMET")).toBe(true);
  });

  it("enforces spontaneous full-round casting time and Quicken Spell Swift override (A_METAMAGIC_05)", () => {
    const fireball = makeFireball({ baseCastingTime: "standard" });
    const sorcState = createMetamagicDrawerState({
      actorId: "sorcerer-14",
      casterType: "spontaneous",
      spells: [fireball],
      ownedMetamagicFeats: ["Empower Spell", "Quicken Spell"],
    });

    // Spontaneous + Empower => full-round action
    const empowered = applyMetamagicToggle(sorcState, "Empower Spell", true);
    expect(empowered.accepted).toBe(true);
    expect(empowered.resolution.effectiveCastingTime).toBe("full-round");
    const empCtx = prepareMetamagicDrawerContext(empowered.state);
    expect(empCtx.castingTimeLabel).toBe("Full-Round");
    expect(empCtx.castingTimeNote).toBe("Spontaneous metamagic");

    // Adding Quicken Spell (+4) overrides spontaneous full-round to Swift!
    const quickened = applyMetamagicToggle(empowered.state, "Quicken Spell", true);
    expect(quickened.accepted).toBe(true);
    expect(quickened.resolution.effectiveSlotLevel).toBe(9); // 3 + 2 + 4 = 9 (legal!)
    expect(quickened.resolution.effectiveCastingTime).toBe("swift");
    const quickCtx = prepareMetamagicDrawerContext(quickened.state);
    expect(quickCtx.castingTimeLabel).toBe("Swift");
    expect(quickCtx.castingTimeNote).toContain("Quicken overrides spontaneous full-round");
  });

  it("rejects Slot > 9 metamagic combinations cleanly without mutating or cloning spells (A_METAMAGIC_01)", () => {
    const fireball = makeFireball();
    const state = createMetamagicDrawerState({
      actorId: "wizard-17",
      spells: [fireball],
      ownedMetamagicFeats: ["Quicken Spell", "Maximize Spell"],
    });

    // Fireball (3) + Quicken (+4) = 7 (legal)
    const step1 = applyMetamagicToggle(state, "Quicken Spell", true);
    expect(step1.accepted).toBe(true);
    expect(step1.resolution.effectiveSlotLevel).toBe(7);

    // Adding Maximize (+3) => Slot 10 > 9 => REJECTED!
    const step2 = applyMetamagicToggle(step1.state, "Maximize Spell", true);
    expect(step2.accepted).toBe(false);
    expect(step2.legal).toBe(false);
    expect(step2.resolution.effectiveSlotLevel).toBe(10);
    expect(step2.violations.some((v) => v.code === "EXCEEDS_MAX_SLOT_LEVEL" && v.axiomId === "A_METAMAGIC_01")).toBe(true);
    expect(step2.clonedSpellCount).toBe(0);
    expect(step2.state.spells).toHaveLength(1);

    // State keeps previous legal overlay (slot 7) and exposes concise error notice
    const ctx = prepareMetamagicDrawerContext(step2.state);
    expect(ctx.effectiveSlotLevel).toBe(7);
    expect(ctx.hasError).toBe(true);
    expect(ctx.activeError?.code).toBe("EXCEEDS_MAX_SLOT_LEVEL");

    // Casting ability score too low (< 10 + effectiveSlotLevel) is rejected (A_METAMAGIC_02)
    const lowIntState = createMetamagicDrawerState({
      actorId: "wizard-13",
      castingAbilityScore: 16,
      spells: [fireball],
      ownedMetamagicFeats: ["Quicken Spell"],
    });
    const lowIntRes = applyMetamagicToggle(lowIntState, "Quicken Spell", true);
    expect(lowIntRes.accepted).toBe(false);
    expect(lowIntRes.violations.some((v) => v.code === "CASTING_ABILITY_TOO_LOW")).toBe(true);
  });

  it("enforces Lesser/Normal/Greater Metamagic Rod caps, 3/day decrement, charge conservation, and 1-rod-per-spell RAW check", () => {
    const fireball = makeFireball();
    const blackTentacles: MetamagicBaseSpell = {
      id: "spell-black-tentacles",
      name: "Black Tentacles",
      baseLevel: 4,
      school: "Conjuration",
    };
    const chainLightning: MetamagicBaseSpell = {
      id: "spell-chain-lightning",
      name: "Chain Lightning",
      baseLevel: 6,
      school: "Evocation",
    };
    const meteorSwarm: MetamagicBaseSpell = {
      id: "spell-meteor-swarm",
      name: "Meteor Swarm",
      baseLevel: 9,
      school: "Evocation",
    };

    const state = createMetamagicDrawerState({
      actorId: "wizard-17",
      spells: [fireball, blackTentacles, chainLightning, meteorSwarm],
      selectedSpellId: blackTentacles.id,
      ownedMetamagicFeats: [],
      rods: [
        {
          id: "rod-lesser-empower",
          name: "Lesser Empower Metamagic Rod",
          metamagic: "Empower Spell",
          tier: "lesser",
          chargesRemaining: 3,
          maxCharges: 3,
        },
        {
          id: "rod-lesser-maximize",
          name: "Lesser Maximize Metamagic Rod",
          metamagic: "Maximize Spell",
          tier: "lesser",
          chargesRemaining: 3,
          maxCharges: 3,
        },
        {
          id: "rod-normal-dazing",
          name: "Normal Dazing Metamagic Rod",
          metamagic: "Dazing Spell",
          tier: "normal",
          chargesRemaining: 3,
          maxCharges: 3,
        },
        {
          id: "rod-greater-extend",
          name: "Greater Extend Metamagic Rod",
          metamagic: "Extend Spell",
          tier: "greater",
          chargesRemaining: 3,
          maxCharges: 3,
        },
      ],
    });

    // 0. Toggling unowned feat directly cannot silently borrow a rod without consuming rod charges
    const bypassAttempt = applyMetamagicToggle(state, "Empower Spell", true, { spellId: fireball.id });
    expect(bypassAttempt.accepted).toBe(false);
    expect(bypassAttempt.violations.some((v) => v.code === "UNOWNED_METAMAGIC")).toBe(true);

    // 1. Lesser rod (<= 3) MUST reject 4th-level Black Tentacles without losing charges
    const tooHigh = applyMetamagicRod(state, "rod-lesser-empower", { spellId: blackTentacles.id });
    expect(tooHigh.accepted).toBe(false);
    expect(tooHigh.violations.some((v) => v.code === "ROD_LEVEL_CAP_EXCEEDED")).toBe(true);
    expect(tooHigh.chargesRemaining).toBe(3);

    // 1b. Normal rod (<= 6) covers 6th-level Chain Lightning and rejects 9th-level Meteor Swarm;
    //     Greater rod (<= 9) covers 9th-level Meteor Swarm.
    const normalOk = applyMetamagicRod(state, "rod-normal-dazing", { spellId: chainLightning.id });
    expect(normalOk.accepted).toBe(true);
    expect(normalOk.resolution.effectiveSlotLevel).toBe(6);
    const normalTooHigh = applyMetamagicRod(state, "rod-normal-dazing", { spellId: meteorSwarm.id });
    expect(normalTooHigh.accepted).toBe(false);
    expect(normalTooHigh.violations.some((v) => v.code === "ROD_LEVEL_CAP_EXCEEDED")).toBe(true);
    const greaterOk = applyMetamagicRod(state, "rod-greater-extend", { spellId: meteorSwarm.id });
    expect(greaterOk.accepted).toBe(true);
    expect(greaterOk.resolution.effectiveSlotLevel).toBe(9);

    // 2. Lesser rod covers 3rd-level Fireball cleanly at Level 3 slot and decrements 3 -> 2 -> 1 -> 0
    const use1 = applyMetamagicRod(state, "rod-lesser-empower", { spellId: fireball.id });
    expect(use1.accepted).toBe(true);
    expect(use1.legal).toBe(true);
    expect(use1.resolution.effectiveSlotLevel).toBe(3);
    expect(use1.resolution.rodCoveredMetamagic).toBe("empower spell");
    expect(use1.chargesRemaining).toBe(2);
    expect(use1.clonedSpellCount).toBe(0);

    // 3. Attempting to stack a second rod on the same spell is rejected (CRB p. 536: max 1 rod per spell)
    const secondRod = applyMetamagicRod(use1.state, "rod-lesser-maximize", { spellId: fireball.id });
    expect(secondRod.accepted).toBe(false);
    expect(secondRod.violations.some((v) => v.code === "MULTIPLE_RODS_FORBIDDEN")).toBe(true);
    expect(secondRod.state.rods.find((r) => r.id === "rod-lesser-maximize")?.chargesRemaining).toBe(3);

    // 4. Remaining daily charges decrement cleanly to 0, then 4th cast rejects with ROD_CHARGES_EXHAUSTED
    const use2 = applyMetamagicRod(use1.state, "rod-lesser-empower", { spellId: fireball.id });
    expect(use2.accepted).toBe(true);
    expect(use2.chargesRemaining).toBe(1);

    const use3 = applyMetamagicRod(use2.state, "rod-lesser-empower", { spellId: fireball.id });
    expect(use3.accepted).toBe(true);
    expect(use3.chargesRemaining).toBe(0);

    // Current paid cast remains legal while rod truthfully displays 0/3 remaining
    const ctxAfter3 = prepareMetamagicDrawerContext(use3.state);
    expect(ctxAfter3.legal).toBe(true);
    expect(ctxAfter3.effectiveSlotLevel).toBe(3);
    expect(ctxAfter3.rods.find((r) => r.id === "rod-lesser-empower")?.chargesLabel).toBe("0/3");

    const use4 = applyMetamagicRod(use3.state, "rod-lesser-empower", { spellId: fireball.id });
    expect(use4.accepted).toBe(false);
    expect(use4.violations.some((v) => v.code === "ROD_CHARGES_EXHAUSTED")).toBe(true);
    expect(use4.chargesRemaining).toBe(0);

    // Deselecting active rod clears rod-only metamagic cleanly
    const deselected = applyMetamagicRod(use1.state, null, { spellId: fireball.id });
    expect(deselected.accepted).toBe(true);
    expect(deselected.rodId).toBeNull();
    expect(prepareMetamagicDrawerContext(deselected.state).hasActiveMetamagic).toBe(false);
  });

  it("supports 1-click Pearl of Power (prepared) and Runestone of Power (spontaneous) slot recall", () => {
    const fireball = makeFireball({ preparedMax: 2, preparedRemaining: 1 });
    const wizState = createMetamagicDrawerState({
      actorId: "wizard-12",
      casterType: "prepared",
      spells: [fireball],
      recallItems: [
        {
          id: "pearl-3",
          name: "Pearl of Power (3rd)",
          kind: "pearl-of-power",
          spellLevel: 3,
          chargesRemaining: 1,
          maxCharges: 1,
        },
        {
          id: "pearl-1",
          name: "Pearl of Power (1st)",
          kind: "pearl-of-power",
          spellLevel: 1,
          chargesRemaining: 1,
          maxCharges: 1,
        },
      ],
    });

    // Wrong-level Pearl rejected cleanly
    const wrongLevel = recallSpellWithPearlOfPower(wizState, "pearl-1", fireball.id);
    expect(wrongLevel.recalled).toBe(false);
    expect(wrongLevel.error?.code).toBe("RECALL_LEVEL_MISMATCH");

    // Matching 3rd-level Pearl recalls Fireball without cloning spell items
    const recalled = recallSpellWithPearlOfPower(wizState, "pearl-3", fireball.id);
    expect(recalled.recalled).toBe(true);
    expect(recalled.recalledLevel).toBe(3);
    expect(recalled.chargesRemaining).toBe(0);
    expect(recalled.clonedSpellCount).toBe(0);
    expect(recalled.state.spells).toHaveLength(1);
    expect(recalled.state.spells[0]?.preparedRemaining).toBe(2);
    expect(recalled.state.spells[0]?.expendedCount).toBe(0);

    // Reusing spent Pearl is rejected cleanly
    const spent = recallSpellWithPearlOfPower(recalled.state, "pearl-3", fireball.id);
    expect(spent.recalled).toBe(false);
    expect(spent.error?.code).toBe("RECALL_CHARGES_EXHAUSTED");

    // Spontaneous caster uses Runestone of Power (and cannot use Pearl of Power)
    const sorcState = createMetamagicDrawerState({
      actorId: "sorcerer-12",
      casterType: "spontaneous",
      spells: [fireball],
      spellSlots: {
        3: { level: 3, max: 6, remaining: 4 },
      },
      recallItems: [
        {
          id: "pearl-3",
          name: "Pearl of Power (3rd)",
          kind: "pearl-of-power",
          spellLevel: 3,
        },
        {
          id: "runestone-3",
          name: "Runestone of Power (3rd)",
          kind: "runestone-of-power",
          spellLevel: 3,
        },
      ],
    });

    const wrongCaster = recallSpellWithPearlOfPower(sorcState, "pearl-3");
    expect(wrongCaster.recalled).toBe(false);
    expect(wrongCaster.error?.code).toBe("RECALL_CASTER_TYPE_MISMATCH");

    const runestoneOk = recallSpellWithPearlOfPower(sorcState, "runestone-3");
    expect(runestoneOk.recalled).toBe(true);
    expect(runestoneOk.recalledLevel).toBe(3);
    expect(runestoneOk.chargesRemaining).toBe(0);
    expect(runestoneOk.state.spellSlots[3]?.remaining).toBe(5);
  });

  it("exposes all 13 core metamagic feats in catalog and wires ApplicationV2 action handlers", () => {
    const expectedKeys = [
      "empower spell",
      "maximize spell",
      "quicken spell",
      "extend spell",
      "persistent spell",
      "dazing spell",
      "rime spell",
      "solid shadows",
      "fleeting spell",
      "conceal spell",
      "heighten spell",
      "selective spell",
      "reach spell",
    ];
    expect(FEATURED_METAMAGIC_CATALOG.map((c) => c.key)).toEqual(expectedKeys);

    const calls: string[] = [];
    const handlers = createMetamagicDrawerActionHandlers({
      onToggleMetamagic: (k) => {
        calls.push(`toggle:${k}`);
      },
      onApplyMetamagicRod: (id) => {
        calls.push(`rod:${id}`);
      },
      onRecallSpell: (id) => {
        calls.push(`recall:${id}`);
      },
      onClose: () => {
        calls.push("close");
      },
    });

    handlers.toggleMetamagic?.({}, { dataset: { metamagic: "empower spell" } });
    handlers.applyMetamagicRod?.({}, { dataset: { rodId: "rod-1" } });
    handlers.recallSpell?.({}, { dataset: { itemId: "pearl-3" } });
    handlers.closeMetamagicDrawer?.({}, {});

    expect(calls).toEqual(["toggle:empower spell", "rod:rod-1", "recall:pearl-3", "close"]);
    expect(closeMetamagicDrawer(openMetamagicDrawer(createMetamagicDrawerState({
      actorId: "w",
      spells: [],
    }))).open).toBe(false);
  });
});

describe("Phase 3-2: Opt-In Role-Aware Build Inspector", () => {
  it("Wizard 12 Build Inspector exempts sword To-Hit/EDV cleanly, credits concealment AC, and collapses empty audit", () => {
    const preparedWizard = buildPreparedWizard12();
    const uiClosed = createBuildInspectorState();

    // Strictly opt-in: never opens on hover, opens only on explicit click
    expect(uiClosed.open).toBe(false);
    expect(openBuildInspector(uiClosed, "hover").open).toBe(false);
    const uiOpen = openBuildInspector(uiClosed, "click");
    expect(uiOpen.open).toBe(true);

    const ctx = prepareBuildInspectorContext({
      name: "Illusionist Wizard 12",
      preparedActor: preparedWizard,
      role: "primary-caster",
      stats: {
        attack_bonus: 5,
        edv: 4,
        spell_dc: 27,
        hp: 84,
      },
      missChancePct: 50,
      uiState: uiOpen,
    });

    expect(ctx.inspectorRole).toBe("primary-caster");
    expect(ctx.engineRole).toBe("controller");
    expect(ctx.roleChoices.map((r) => r.id)).toEqual([...INSPECTOR_PRIMARY_ROLES]);

    // Sword To-Hit & Weapon EDV MUST be exempt and NEVER graded or displayed as Red!
    expect(ctx.exemptMetrics).toEqual(["attack_bonus", "edv"]);
    expect(ctx.metricRows.some((r) => r.metric === "attack_bonus")).toBe(false);
    expect(ctx.metricRows.some((r) => r.metric === "edv")).toBe(false);

    // Spell DC 27 is GREEN; raw AC 23 + 7 (50% concealment/Mirror Image) = 30 -> ORANGE/GREEN without false nag
    expect(ctx.metricRows.find((r) => r.metric === "spell_dc")?.grade).toBe("GREEN");
    const acRow = ctx.metricRows.find((r) => r.metric === "ac");
    expect(acRow?.rawValue).toBe(23);
    expect(acRow?.effectiveValue).toBe(30);
    expect(acRow?.grade).toBe("ORANGE");
    expect(ctx.hasDefenseImbalance).toBe(false);
    expect(ctx.defenseImbalanceHeadline).toBeNull();
    expect(ctx.defenseBalanceScore).toBe(100);

    // Zero stacking issues -> Stacking & Errata Audit collapses cleanly!
    expect(ctx.hasStackingIssues).toBe(false);
    expect(ctx.stackingAuditExpanded).toBe(false);

    // Honest provenance & Standard-30 band comparison
    expect(ctx.original_book_verified).toBe(false);
    expect(ctx.provenance.original_book_verified).toBe(false);
    expect(ctx.provenance.bestiarySampleSize).toBe(3658);
    expect(ctx.provenance.standardCohortSize).toBe(30);
    expect(ctx.tableBandSummary).toBe("Standard Table");
    expect(ctx.tableBandsExpanded).toBe(false);

    // Switching role to melee-martial exempts spell_dc cleanly
    const martialState = setBuildInspectorRole(
      toggleBuildInspectorSection(uiOpen, "tableBands", true),
      "melee-martial",
    );
    const martialCtx = prepareBuildInspectorContext({
      name: "Greatsword Fighter 12",
      level: 12,
      stats: { attack_bonus: 22, edv: 62, spell_dc: 10, ac: 30, fort: 15, ref: 11, will: 12, hp: 132, initiative: 6 },
      uiState: martialState,
    });
    expect(martialCtx.exemptMetrics).toEqual(["spell_dc"]);
    expect(martialCtx.metricRows.some((r) => r.metric === "spell_dc")).toBe(false);
    expect(martialCtx.tableBandsExpanded).toBe(true);
    expect(closeBuildInspector(martialState).open).toBe(false);
  });

  it("flags imbalanced Fighter (AC 39 BLUE + Will +4 RED) with NOT RECOMMENDED (Defense Imbalance) and actionable fixes", () => {
    const ctx = prepareBuildInspectorContext({
      name: "Glass Fortress Fighter 12",
      level: 12,
      role: "melee-martial",
      stats: {
        attack_bonus: 21,
        edv: 58,
        ac: 39,
        touch_ac: 14,
        fort: 16,
        ref: 11,
        will: 4,
        hp: 132,
        initiative: 5,
      },
      upgradeCandidates: [
        { id: "item:ring_prot_4", name: "Ring of Protection +4", improvesMetrics: ["ac"] },
        { id: "item:cloak_res_5", name: "Cloak of Resistance +5", improvesMetrics: ["fort", "ref", "will"] },
      ],
      uiState: openBuildInspector(createBuildInspectorState(), "click"),
    });

    expect(ctx.metricRows.find((r) => r.metric === "ac")?.grade).toBe("BLUE");
    expect(ctx.metricRows.find((r) => r.metric === "will")?.grade).toBe("RED");

    // Unmistakable NOT RECOMMENDED (Defense Imbalance) notice with exact CR 12 failure probability (80% vs DC 21)
    expect(ctx.hasDefenseImbalance).toBe(true);
    expect(ctx.defenseImbalanceHeadline).toBe("NOT RECOMMENDED (Defense Imbalance)");
    expect(ctx.defenseImbalanceNotices).toHaveLength(1);

    const willNotice = ctx.defenseImbalanceNotices[0]!;
    expect(willNotice.badge).toBe("NOT RECOMMENDED (Defense Imbalance)");
    expect(willNotice.vulnerableDefense).toBe("will");
    expect(willNotice.vulnerableValueLabel).toBe("+4");
    expect(willNotice.vulnerableGrade).toBe("RED");
    expect(willNotice.overInvestedSummary).toContain("Armor Class 39 (BLUE)");
    expect(willNotice.failureProbability).toBe(0.8);
    expect(willNotice.failureProbabilityPct).toBe(80);
    expect(willNotice.crTargetSummary).toContain("80% failure vs CR 12 primary DC 21");

    // Concrete PF1e fixes named explicitly
    expect(willNotice.suggestedFixes).toContain("Cloak of Resistance");
    expect(willNotice.suggestedFixes.some((f) => f.includes("Clear Spindle Ioun Stone"))).toBe(true);
    expect(willNotice.suggestedFixes.some((f) => f.includes("Amber Spindle"))).toBe(true);
    expect(willNotice.fixSummary).toContain("Cloak of Resistance");
    expect(willNotice.fixSummary).toContain("Clear Spindle Ioun Stone");

    // Upgrade candidates downgraded/promoted accurately
    expect(ctx.upgradeAdvice.find((u) => u.candidateId === "item:ring_prot_4")?.badge).toBe(
      "NOT RECOMMENDED (Defense Imbalance)",
    );
    expect(ctx.upgradeAdvice.find((u) => u.candidateId === "item:cloak_res_5")?.badge).toBe(
      "RECOMMENDED (Closes Defense Hole)",
    );

    // Table band comparison flags skewed High-Op AC + Low-Op Will transparently
    expect(ctx.tableBandSummary).toBe("Mixed (Skewed)");
    expect(ctx.tableBandRows.find((r) => r.metric === "ac")?.bandLabel).toBe("High-Op");
    expect(ctx.tableBandRows.find((r) => r.metric === "will")?.bandLabel).toBe("Low-Op");

    // Lethal low-ORANGE Will (+11 at CR 12, -4 vs Green 15) alongside BLUE AC also triggers NOT RECOMMENDED!
    const lowOrangeWillCtx = prepareBuildInspectorContext({
      name: "Low-Orange Will Fighter 12",
      level: 12,
      role: "melee-martial",
      stats: { ac: 36, fort: 16, ref: 12, will: 11, hp: 130 },
    });
    expect(lowOrangeWillCtx.hasDefenseImbalance).toBe(true);
    expect(lowOrangeWillCtx.defenseImbalanceHeadline).toBe("NOT RECOMMENDED (Defense Imbalance)");
    expect(lowOrangeWillCtx.defenseImbalanceNotices[0]?.severity).toBe("MODERATE_DEFENSE_IMBALANCE");
    expect(lowOrangeWillCtx.defenseImbalanceNotices[0]?.failureProbabilityPct).toBe(45);

    // Verify remaining Inspector roles (ranged-martial, gish, skill-support) calibrate exemptions accurately
    const rangedCtx = prepareBuildInspectorContext({
      name: "Archer Ranger 12",
      level: 12,
      role: "ranged-martial",
      stats: { attack_bonus: 22, edv: 60, spell_dc: 12, ac: 28, fort: 14, ref: 17, will: 12, hp: 110, initiative: 10 },
    });
    expect(rangedCtx.exemptMetrics).toEqual(["spell_dc"]);

    const gishCtx = prepareBuildInspectorContext({
      name: "Scimitar Magus 12",
      level: 12,
      role: "gish",
      stats: { attack_bonus: 20, edv: 58, spell_dc: 23, ac: 29, fort: 13, ref: 14, will: 12, hp: 108, initiative: 6 },
    });
    expect(gishCtx.exemptMetrics).toEqual([]);
    expect(gishCtx.metricRows.some((r) => r.metric === "attack_bonus")).toBe(true);
    expect(gishCtx.metricRows.some((r) => r.metric === "spell_dc")).toBe(true);

    const supportCtx = prepareBuildInspectorContext({
      name: "Triage Bard 12",
      level: 12,
      role: "skill-support",
      stats: { attack_bonus: 12, edv: 15, spell_dc: 24, ac: 27, fort: 12, ref: 16, will: 14, hp: 96, initiative: 10 },
    });
    expect(supportCtx.exemptMetrics).toEqual(["attack_bonus", "edv"]);
  });

  it("surfaces Barkskin +3 vs Amulet +2 shadowed bonus, Trap_118 FAQ conflict, and Trap_135 same-source stack", () => {
    // 1. Live pipeline: Barkskin +3 shadowing Amulet of Natural Armor +2
    const pipeline = createActorPreparationPipeline();
    const preparedWithOverlap = pipeline.prepare({
      actorId: "ranger-12",
      rulesetVariant: "paizo_1pp",
      rules: [],
      baseRollContext: emptyContext(),
      level: 12,
      bab: 12,
      baseAbilities: { str: 18, dex: 16, con: 14, int: 10, wis: 14, cha: 10 },
      baseSaves: { fort: 8, ref: 8, will: 4 },
      classes: { ranger: 12 },
      items: [
        {
          id: "item-amulet-na-2",
          name: "Amulet of Natural Armor +2",
          tag: "item:amulet_na_2",
          type: "equipment",
          enabled: true,
          rules: [
            {
              key: "FlatModifier",
              selector: "ac",
              value: 2,
              bonusType: "naturalArmorEnhancement",
              sourceTag: "item:amulet_na_2",
              label: "Amulet of Natural Armor +2",
            },
          ],
        },
        {
          id: "buff-barkskin",
          name: "Barkskin",
          tag: "spell:barkskin",
          type: "buff",
          enabled: true,
          rules: [
            {
              key: "FlatModifier",
              selector: "ac",
              value: 3,
              bonusType: "naturalArmorEnhancement",
              sourceTag: "spell:barkskin",
              label: "Barkskin",
            },
          ],
        },
      ],
    });

    // 2. BonusLedger carrying Trap_118 (double Cha-to-AC) and Trap_135 (same-source Ioun Stones)
    const errataLedger = new BonusLedger([
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:monk:scaled_fist",
        sourceLabel: "Scaled Fist AC Bonus",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "ac",
        bonusType: "untyped",
        value: 4,
        sourceTag: "class:oracle:natures_whispers",
        sourceLabel: "Nature's Whispers",
        abilitySource: "cha",
        abilityDerivation: "untypedAbilityMod",
      },
      {
        target: "cl",
        bonusType: "untyped",
        value: 1,
        sourceTag: "Orange Prism Ioun Stone #1",
        sourceLabel: "Orange Prism Ioun Stone",
      },
      {
        target: "cl",
        bonusType: "untyped",
        value: 1,
        sourceTag: "Orange Prism Ioun Stone #2",
        sourceLabel: "Orange Prism Ioun Stone",
      },
    ]);

    const ctx = prepareBuildInspectorContext({
      name: "Audit Subject 12",
      preparedActor: preparedWithOverlap,
      bonusLedger: errataLedger,
    });

    expect(ctx.hasStackingIssues).toBe(true);
    expect(ctx.stackingAuditExpanded).toBe(true);
    // Deduplicated across projected ac-normal / ac-ff: exactly 3 distinct issues!
    expect(ctx.stackingIssues).toHaveLength(3);

    const barkskinShadow = ctx.stackingIssues.find((i) => i.category === "shadowed-bonus");
    expect(barkskinShadow).toBeDefined();
    expect(barkskinShadow?.targetLabel).toBe("Armor Class");
    expect(barkskinShadow?.shadowedLabel).toBe("Amulet of Natural Armor +2");
    expect(barkskinShadow?.winnerLabel).toBe("Barkskin");
    expect(barkskinShadow?.summary).toContain("Barkskin (+3) shadows Amulet of Natural Armor +2 (+2)");

    const trap118 = ctx.stackingIssues.find((i) => i.category === "faq-double-ability");
    expect(trap118?.errataCode).toBe("Trap_118");
    expect(trap118?.tag).toBe("Double Ability Mod");
    expect(trap118?.tag).not.toContain("Trap_118");

    const trap135 = ctx.stackingIssues.find((i) => i.category === "same-source-stack");
    expect(trap135?.errataCode).toBe("Trap_135");
    expect(trap135?.tag).toBe("Same Source");
    expect(trap135?.tag).not.toContain("Trap_135");

    // Verify action handler wiring
    const events: string[] = [];
    const handlers = createBuildInspectorActionHandlers({
      onSelectRole: (r) => {
        events.push(`role:${r}`);
      },
      onToggleSection: (s) => {
        events.push(`section:${s}`);
      },
      onClose: () => {
        events.push("close");
      },
    });
    handlers.selectInspectorRole?.({}, { dataset: { role: "gish" } });
    handlers.toggleInspectorSection?.({}, { dataset: { section: "tableBands" } });
    handlers.closeBuildInspector?.({}, {});
    expect(events).toEqual(["role:gish", "section:tableBands", "close"]);
  });

  it("enforces zero-clutter template hygiene, opt-in app metadata, and zero-warning lightningcss dark/light CSS", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    const metamagicHbs = fs.readFileSync(
      path.join(root, "public/templates/ux-next/metamagic-drawer.hbs"),
      "utf8",
    );
    const inspectorHbs = fs.readFileSync(
      path.join(root, "public/templates/ux-next/build-inspector.hbs"),
      "utf8",
    );
    const inspectorCss = fs.readFileSync(
      path.join(root, "css/next/inspector.css"),
      "utf8",
    );

    // Strictly opt-in metadata (never rendered on active combat play sheet)
    expect(METAMAGIC_DRAWER_TEMPLATE).toBe("systems/pf1-next/templates/ux-next/metamagic-drawer.hbs");
    expect(BUILD_INSPECTOR_TEMPLATE).toBe("systems/pf1-next/templates/ux-next/build-inspector.hbs");
    expect(METAMAGIC_DRAWER_APP_OPTIONS.optInOnly).toBe(true);
    expect(METAMAGIC_DRAWER_APP_OPTIONS.renderOnCombatSheet).toBe(false);
    expect(BUILD_INSPECTOR_APP_OPTIONS.optInOnly).toBe(true);
    expect(BUILD_INSPECTOR_APP_OPTIONS.renderOnCombatSheet).toBe(false);

    // Zero-clutter Handlebars template checks: no unsolicited tooltips, no arbitrary counts
    for (const hbs of [metamagicHbs, inspectorHbs]) {
      expect(hbs).toContain('role="dialog"');
      expect(hbs).not.toContain("data-tooltip");
      expect(hbs).not.toMatch(/\btitle="/);
      expect(hbs).not.toMatch(/rules\s+(?:loaded|evaluated)/i);
      expect(hbs).not.toMatch(/modifiers?\s+(?:loaded|evaluated)/i);
    }

    expect(metamagicHbs).toContain("pf1n-app-shell");
    expect(metamagicHbs).toContain("pf1n-app-footer");
    expect(metamagicHbs).toContain('pf1n-tag pf1n-tag--accent">Active<');
    expect(metamagicHbs).not.toMatch(/\bstyle\s*=/i);
    expect(metamagicHbs).toContain('data-action="toggleMetamagic"');
    expect(metamagicHbs).toContain('data-action="applyMetamagicRod"');
    expect(metamagicHbs).toContain('data-action="recallSpell"');
    expect(metamagicHbs).toContain('data-action="closeMetamagicDrawer"');

    const evoCtx = prepareMetamagicDrawerContext(
      createMetamagicDrawerState({
        actorId: "actor-school-fmt",
        spells: [{ id: "sp-fb", name: "Fireball", baseLevel: 3, school: "evo" }],
        selectedSpellId: "sp-fb",
      }),
    );
    expect(evoCtx.spell?.school).toBe("Evocation");

    expect(inspectorHbs).toContain('data-action="selectInspectorRole"');
    expect(inspectorHbs).toContain('data-action="closeBuildInspector"');
    expect(inspectorHbs).toContain('data-section="defense-imbalance"');
    expect(inspectorHbs).toContain('data-section="stacking-audit"');
    expect(inspectorHbs).toContain('data-section="table-bands"');
    expect(inspectorHbs).not.toContain("Calibrated against 3,658");
    expect(inspectorHbs).not.toContain("Standard-30");

    // Unified root-token CSS assigned to layer(pf1n.surfaces) via _index.css (no nested @layer)
    const cssIndex = fs.readFileSync(path.join(root, "css/next/_index.css"), "utf8");
    expect(cssIndex).toContain('@import "inspector.css" layer(pf1n.surfaces);');
    expect(inspectorCss).not.toMatch(/@layer\s+pf1n\.surfaces\b/);
    expect(inspectorCss).toContain(".pf1-next-metamagic-drawer");
    expect(inspectorCss).toContain(".pf1-next-build-inspector");
    expect(inspectorCss).not.toContain("--pf1-insp-");
    expect(inspectorCss).toContain("var(--pf1n-");
    expect(inspectorCss).toContain("tabular-nums");
    expect(inspectorCss).toContain("prefers-reduced-motion");
    expect(inspectorHbs).toContain("pf1n-app-shell");
    expect(inspectorHbs).toContain("pf1n-segmented");
    expect(inspectorHbs).toContain('{{> "systems/pf1-next/templates/ux-next/parts/benchpressing-matrix.hbs"');

    const compiled = lightningTransform({
      filename: "css/next/inspector.css",
      code: Buffer.from(inspectorCss),
      minify: true,
      targets: { chrome: 146 << 16, firefox: 150 << 16 },
    });
    expect(compiled.warnings).toEqual([]);
    expect(compiled.code.byteLength).toBeGreaterThan(0);
  });
});
