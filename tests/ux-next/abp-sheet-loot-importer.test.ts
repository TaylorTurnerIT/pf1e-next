import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { BonusLedger } from "../../module/engine/bonus-ledger";
import type { RollContext } from "../../module/engine/types";
import {
  DEFAULT_ABP_RULES_CONFIG,
  computeAbpWblGp,
  normalizeAbpConfig,
  type AbpPipelineSummary,
  type AbpRulesConfig,
  type ActorAbpSelections,
} from "../../module/rules/abp-engine";
import type { RollTableEntry } from "../../module/rules/mythic-and-tech-engine";
import { createActorPreparationPipeline } from "../../module/rules/pipeline";
import {
  createCharacterSheetUiState,
  prepareCharacterSheetContext,
  setCharacterSheetTab,
  toggleClothingAbpAttunement,
  toggleItemAbpAttunement,
  type PrepareCharacterSheetInput,
  type SheetInventoryItemInput,
} from "../../module/ux-next/sheets/character-sheet";
import {
  buildModifierBreakdownView,
  createModifierPopoverState,
  formatAbpSourceLabel,
  openModifierPopover,
  toggleModifierPopover,
} from "../../module/ux-next/components/modifier-popover";
import {
  createSubsystemsHubState,
  dispatchSubsystemsHubAction,
  evaluateAbpLootItemPricing,
  filterUeLootTableResultsForAbp,
  prepareSubsystemsHubContext,
  sanitizeSubsystemsHubStateForFlag,
  type SubsystemsHubActorSnapshot,
} from "../../module/ux-next/apps/subsystems-hub";
import {
  importPf1Actor,
  previewImportMigration,
  rollbackImportedDocument,
} from "../../module/compat/pf1-importer";

function emptyRollContext(): RollContext {
  return { options: new Set<string>(), values: new Map<string, number | string>() };
}

function makeStandardAbpConfig(
  overrides?: Partial<Omit<AbpRulesConfig, "tweaks">> & {
    readonly tweaks?: Partial<AbpRulesConfig["tweaks"]>;
  },
): AbpRulesConfig {
  return normalizeAbpConfig({
    mode: "standard",
    scope: "pc",
    preset: "raw_unchained",
    ...overrides,
  });
}

function preparePipelineWithAbp(
  level: number,
  config: AbpRulesConfig,
  selections?: ActorAbpSelections,
  extraItems: Parameters<ReturnType<typeof createActorPreparationPipeline>["prepare"]>[0]["items"] = [],
  equippedArmors: Parameters<ReturnType<typeof createActorPreparationPipeline>["prepare"]>[0]["equippedArmors"] = [],
) {
  const pipeline = createActorPreparationPipeline();
  return pipeline.prepare({
    actorId: "abp-hero",
    rulesetVariant: "paizo_1pp",
    rules: [],
    baseRollContext: emptyRollContext(),
    baseAbilities: { str: 16, dex: 14, con: 14, int: 12, wis: 12, cha: 10 },
    level,
    bab: level,
    baseSaves: { fort: 6, ref: 4, will: 4 },
    classes: { fighter: level },
    items: extraItems,
    equippedArmors,
    abp: {
      config,
      ...(selections ? { selections } : {}),
      actorKind: "pc",
    },
  });
}

function makeSheetInput(
  overrides?: Partial<PrepareCharacterSheetInput>,
): PrepareCharacterSheetInput {
  return {
    name: "Valeros",
    raceName: "Human",
    classSummary: "Fighter 10",
    level: 10,
    alignment: "Neutral Good",
    speedLandFt: 30,
    hpCurrent: 92,
    hpMax: 92,
    ac: 24,
    acTouch: 14,
    acFlatFooted: 22,
    fort: 12,
    ref: 9,
    will: 7,
    initiative: 2,
    bab: 10,
    cmb: 14,
    cmd: 28,
    cmdFlatFooted: 26,
    meleeAttackBonus: 14,
    rangedAttackBonus: 12,
    abilities: [
      { key: "str", labelShort: "STR", total: 18, mod: 4 },
      { key: "dex", labelShort: "DEX", total: 14, mod: 2 },
      { key: "con", labelShort: "CON", total: 14, mod: 2 },
      { key: "int", labelShort: "INT", total: 14, mod: 2 },
      { key: "wis", labelShort: "WIS", total: 12, mod: 1 },
      { key: "cha", labelShort: "CHA", total: 10, mod: 0 },
    ],
    skills: [
      { key: "per", name: "Perception", total: 11, ranks: 10, pinned: true },
    ],
    inventory: [
      { id: "wpn-longsword", name: "Masterwork Longsword", kind: "weapon", equipped: true, weight: 4 },
      { id: "wpn-shortsword", name: "Masterwork Shortsword", kind: "weapon", equipped: true, weight: 2 },
      { id: "arm-plate", name: "Masterwork Full Plate", kind: "armor", equipped: true, weight: 50 },
      { id: "shd-heavy", name: "Heavy Steel Shield", kind: "shield", equipped: true, weight: 15 },
      { id: "item-potion", name: "Potion of Cure Light Wounds", kind: "consumable", equipped: false, quantity: 3, weight: 0.1 },
    ],
    ...overrides,
  };
}

function makeSubsystemsActor(
  overrides: Partial<SubsystemsHubActorSnapshot> = {},
): SubsystemsHubActorSnapshot {
  return {
    actorId: "pc-abp-1",
    actorName: "Kyra",
    actorType: "character",
    totalCharacterLevel: 8,
    currentHp: 68,
    maxHp: 68,
    bab: 6,
    abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 18, cha: 14 },
    saves: { fort: 8, ref: 3, will: 10 },
    classes: [{ slug: "cleric", name: "Cleric", level: 8 }],
    feats: [],
    items: [],
    ...overrides,
  };
}

function makeMixedLootTable(): RollTableEntry {
  return {
    id: "ue-mixed-table",
    uuid: "Compendium.pf1-next.rolltables.RollTable.ue-mixed-table",
    name: "Medium Wondrous & Weapons",
    formula: "1d100",
    replacement: true,
    results: [
      {
        id: "r-cloak",
        range: [1, 25],
        weight: 25,
        type: "text",
        name: "Cloak of Resistance +2",
        text: null,
        documentCollection: null,
        documentId: null,
        documentUuid: null,
      },
      {
        id: "r-ring",
        range: [26, 50],
        weight: 25,
        type: "text",
        name: "Ring of Protection +2",
        text: null,
        documentCollection: null,
        documentId: null,
        documentUuid: null,
      },
      {
        id: "r-sword-pure",
        range: [51, 70],
        weight: 20,
        type: "text",
        name: "+2 Longsword",
        text: null,
        documentCollection: null,
        documentId: null,
        documentUuid: null,
      },
      {
        id: "r-boots",
        range: [71, 85],
        weight: 15,
        type: "text",
        name: "Boots of Speed",
        text: null,
        documentCollection: null,
        documentId: null,
        documentUuid: null,
      },
      {
        id: "r-belt-hybrid",
        range: [86, 100],
        weight: 15,
        type: "text",
        name: "Belt of Dwarvenkind",
        text: null,
        documentCollection: null,
        documentId: null,
        documentUuid: null,
      },
    ],
  };
}

function makePureBigSixOnlyTable(): RollTableEntry {
  return {
    id: "ue-big-six-only",
    uuid: "Compendium.pf1-next.rolltables.RollTable.ue-big-six-only",
    name: "Pure Big Six Only",
    formula: "1d100",
    replacement: true,
    results: [
      {
        id: "r-1",
        range: [1, 50],
        weight: 50,
        type: "text",
        name: "Cloak of Resistance +3",
        text: null,
        documentCollection: null,
        documentId: null,
        documentUuid: null,
      },
      {
        id: "r-2",
        range: [51, 100],
        weight: 50,
        type: "text",
        name: "Amulet of Natural Armor +2",
        text: null,
        documentCollection: null,
        documentId: null,
        documentUuid: null,
      },
    ],
  };
}

function makeLegacyPf1Actor() {
  return {
    _id: "legacy-paladin-1",
    name: "Seelah (Legacy pf1)",
    type: "character",
    system: {
      abilities: {
        str: { value: 18 },
        dex: { value: 12 },
        con: { value: 14 },
        int: { value: 10 },
        wis: { value: 12 },
        cha: { value: 16 },
      },
      attributes: {
        bab: { total: 10 },
        hd: { total: 10 },
        savingThrows: {
          fort: { base: 7 },
          ref: { base: 3 },
          will: { base: 7 },
        },
      },
    },
    items: [
      {
        _id: "it-cloak",
        name: "Cloak of Resistance +3",
        type: "equipment",
        system: {
          subType: "wondrous",
          slot: "shoulders",
          equipped: true,
          carried: true,
          changes: [{ formula: "3", target: "allSavingThrows", type: "resist" }],
        },
      },
      {
        _id: "it-ring",
        name: "Ring of Protection +2",
        type: "equipment",
        system: {
          subType: "wondrous",
          slot: "ring",
          equipped: true,
          carried: true,
          changes: [{ formula: "2", target: "ac", type: "deflection" }],
        },
      },
      {
        _id: "it-belt-spare",
        name: "Belt of Giant Strength +2",
        type: "equipment",
        system: {
          subType: "wondrous",
          slot: "belt",
          equipped: false,
          carried: true,
          changes: [{ formula: "2", target: "str", type: "enh" }],
        },
      },
      {
        _id: "it-sword",
        name: "+2 Longsword",
        type: "weapon",
        system: {
          enh: 2,
          equipped: true,
          carried: true,
        },
      },
      {
        _id: "it-armor",
        name: "+1 Full Plate",
        type: "equipment",
        system: {
          subType: "armor",
          slot: "armor",
          equipped: true,
          carried: true,
          armor: { value: 9, enh: 1, dex: 1 },
        },
      },
      {
        _id: "it-boots",
        name: "Boots of Speed",
        type: "equipment",
        system: {
          subType: "wondrous",
          slot: "feet",
          equipped: true,
          carried: true,
        },
      },
      {
        _id: "it-barkskin",
        name: "Barkskin",
        type: "buff",
        system: {
          active: true,
          changes: [{ formula: "4", target: "nac", type: "enh" }],
        },
      },
    ],
  };
}

describe("Phase 4B-1: Zero-Clutter Character Sheet & Template ABP Support", () => {
  it("renders ZERO ABP controls or disclosure state when ABP is disabled or abpSummary is null", () => {
    const disabledCtx = prepareCharacterSheetContext(
      makeSheetInput({
        abpSummary: null,
        abpConfig: DEFAULT_ABP_RULES_CONFIG,
        uiState: setCharacterSheetTab(createCharacterSheetUiState(), "inventory"),
      }),
    );

    expect(disabledCtx.abp).toBeNull();
    expect(disabledCtx.isInventoryTab).toBe(true);
    expect(disabledCtx.inventory.every((it) => it.attunementSlot === null)).toBe(true);
    expect(disabledCtx.inventory.every((it) => it.showAttunementToggle === false)).toBe(true);
    expect(disabledCtx.inventory.every((it) => it.attunementAction === null)).toBe(true);

    // Passing disabled abpConfig overrides even a non-null abpSummary defensively
    const prepared = preparePipelineWithAbp(10, makeStandardAbpConfig());
    const suppressedByDisabledConfig = prepareCharacterSheetContext(
      makeSheetInput({
        abpSummary: prepared.stage4.abpSummary,
        abpConfig: DEFAULT_ABP_RULES_CONFIG,
      }),
    );
    expect(suppressedByDisabledConfig.abp).toBeNull();
  });

  it("exposes quiet per-item Inventory attunement strictly when active, weapon/armor ABP on, and not instant_equipped", () => {
    const config = makeStandardAbpConfig({
      tweaks: { reattunementTime: "raw_24h" },
    });
    const selections: ActorAbpSelections = {
      weaponAttunement: {
        mode: "split",
        primaryItemId: "wpn-longsword",
        secondaryItemId: "wpn-shortsword",
        naturalTypes: [],
      },
      armorAttunement: {
        mode: "split",
        primaryItemId: "arm-plate",
        secondaryItemId: "shd-heavy",
        attuneClothing: false,
      },
    };
    const prepared = preparePipelineWithAbp(10, config, selections);
    const ctx = prepareCharacterSheetContext(
      makeSheetInput({
        abpSummary: prepared.stage4.abpSummary,
        abpConfig: config,
        uiState: setCharacterSheetTab(createCharacterSheetUiState(), "inventory"),
      }),
    );

    expect(ctx.abp?.enabled).toBe(true);
    expect(ctx.abp?.showInventoryAttunement).toBe(true);
    // Wearing armor -> clothing toggle MUST NOT appear
    expect(ctx.abp?.attuneClothingToggle).toBeNull();

    const byId = new Map(ctx.inventory.map((it) => [it.id, it]));
    expect(byId.get("wpn-longsword")).toMatchObject({
      attunementEligible: true,
      attunementSlot: "primary",
      showAttunementToggle: true,
      attunementAction: "toggleAbpAttunement",
      attunementLabel: "Primary",
    });
    expect(byId.get("wpn-shortsword")).toMatchObject({
      attunementEligible: true,
      attunementSlot: "secondary",
      showAttunementToggle: true,
      attunementLabel: "Secondary",
    });
    expect(byId.get("arm-plate")?.attunementSlot).toBe("primary");
    expect(byId.get("shd-heavy")?.attunementSlot).toBe("secondary");
    // Consumables are NEVER eligible for attunement
    expect(byId.get("item-potion")).toMatchObject({
      attunementEligible: false,
      attunementSlot: null,
      showAttunementToggle: false,
      attunementAction: null,
    });

    // instant_equipped hides all manual inventory attunement controls
    const instantCfg = makeStandardAbpConfig({
      tweaks: { reattunementTime: "instant_equipped" },
    });
    const instantPrepared = preparePipelineWithAbp(10, instantCfg, selections);
    const instantCtx = prepareCharacterSheetContext(
      makeSheetInput({
        abpSummary: instantPrepared.stage4.abpSummary,
        abpConfig: instantCfg,
      }),
    );
    expect(instantCtx.abp?.showInventoryAttunement).toBe(false);
    expect(instantCtx.abp?.attuneClothingToggle).toBeNull();
    expect(instantCtx.inventory.every((it) => !it.showAttunementToggle)).toBe(true);

    // no_weapon_armor_abp (big_four_only) hides all inventory attunement controls
    const bigFourCfg = makeStandardAbpConfig({ preset: "big_four_only" });
    const bigFourPrepared = preparePipelineWithAbp(10, bigFourCfg);
    const bigFourCtx = prepareCharacterSheetContext(
      makeSheetInput({
        abpSummary: bigFourPrepared.stage4.abpSummary,
        abpConfig: bigFourCfg,
      }),
    );
    expect(bigFourCtx.abp?.showInventoryAttunement).toBe(false);
    expect(bigFourCtx.abp?.attuneClothingToggle).toBeNull();
    expect(bigFourCtx.inventory.every((it) => !it.showAttunementToggle)).toBe(true);
  });

  it("exposes Attune Clothing / Unarmored toggle ONLY when unarmored and supports pure toggle helpers", () => {
    const config = makeStandardAbpConfig({ tweaks: { reattunementTime: "short_10min" } });
    const unarmoredInventory: SheetInventoryItemInput[] = [
      { id: "wpn-staff", name: "Quarterstaff", kind: "weapon", equipped: true },
      { id: "arm-spare", name: "Leather Armor", kind: "armor", equipped: false },
    ];
    let selections: ActorAbpSelections = {
      armorAttunement: { mode: "single", primaryItemId: null, secondaryItemId: null, attuneClothing: false },
      weaponAttunement: { mode: "single", primaryItemId: null, secondaryItemId: null, naturalTypes: [] },
    };

    const prep1 = preparePipelineWithAbp(9, config, selections);
    const ctx1 = prepareCharacterSheetContext(
      makeSheetInput({
        inventory: unarmoredInventory,
        abpSummary: prep1.stage4.abpSummary,
        abpConfig: config,
      }),
    );
    expect(ctx1.abp?.attuneClothingToggle).toMatchObject({
      label: "Attune Clothing / Unarmored",
      active: false,
      bonusFormatted: "+2",
      action: "toggleAbpClothingAttunement",
    });

    // Toggle clothing attunement ON
    selections = toggleClothingAbpAttunement(selections);
    expect(selections.armorAttunement?.attuneClothing).toBe(true);

    // Toggle weapon attunement ON -> primary, then second weapon -> secondary (level 9 has split unlocked)
    selections = toggleItemAbpAttunement(selections, "wpn-staff", "weapon", prep1.stage4.abpSummary!.profile);
    expect(selections.weaponAttunement?.primaryItemId).toBe("wpn-staff");
    selections = toggleItemAbpAttunement(selections, "wpn-dagger", "weapon", prep1.stage4.abpSummary!.profile);
    expect(selections.weaponAttunement?.mode).toBe("split");
    expect(selections.weaponAttunement?.secondaryItemId).toBe("wpn-dagger");

    // Toggling primary weapon again promotes secondary to single primary
    selections = toggleItemAbpAttunement(selections, "wpn-staff", "weapon", prep1.stage4.abpSummary!.profile);
    expect(selections.weaponAttunement?.primaryItemId).toBe("wpn-dagger");
    expect(selections.weaponAttunement?.secondaryItemId).toBeNull();
  });

  it("builds collapsed-by-default Attributes tab disclosure panel with tier bonuses, unspent slots, and policy-gated respec", () => {
    const lockedCfg = makeStandardAbpConfig({
      tweaks: { prowessRetrainingPolicy: "raw_locked" },
    });
    const prepLocked = preparePipelineWithAbp(19, lockedCfg, {
      mentalProwess: ["wis"], // 1 of 5 spent -> 4 unspent
      physicalProwess: ["str", "str"], // 2 of 5 spent -> 3 unspent
      legendaryGifts: [{ giftId: "legendary_ability", target: "str" }], // 1 of 3 spent -> 2 unspent
    });
    const ctxLocked = prepareCharacterSheetContext(
      makeSheetInput({
        level: 19,
        abpSummary: prepLocked.stage4.abpSummary,
        abpConfig: lockedCfg,
        uiState: setCharacterSheetTab(createCharacterSheetUiState(), "attributes"),
      }),
    );

    expect(ctxLocked.isAttributesTab).toBe(true);
    expect(ctxLocked.abp).not.toBeNull();
    expect(ctxLocked.abp?.panelTitle).toBe("Automatic Bonus Progression");
    expect(ctxLocked.abp?.defaultOpen).toBe(false);
    expect(ctxLocked.abp?.tierBonuses.some((r) => r.id === "resistance" && r.valueFormatted === "+5")).toBe(true);
    expect(ctxLocked.abp?.tierBonuses.some((r) => r.id === "deflection" && r.valueFormatted === "+5")).toBe(true);
    expect(ctxLocked.abp?.tierBonuses.some((r) => r.id === "toughening" && r.valueFormatted === "+5")).toBe(true);
    expect(ctxLocked.abp?.unspentSlots.hasAnyUnspent).toBe(true);
    expect(ctxLocked.abp?.unspentSlots.mentalProwess).toBe(4);
    expect(ctxLocked.abp?.unspentSlots.physicalProwess).toBe(3);
    expect(ctxLocked.abp?.unspentSlots.legendaryGifts).toBe(2);
    expect(ctxLocked.abp?.respec).toEqual({
      allowed: false,
      policy: "raw_locked",
      actionLabel: null,
      hint: null,
    });

    const downtimeCfg = makeStandardAbpConfig({
      tweaks: { prowessRetrainingPolicy: "downtime_retrain" },
    });
    const ctxDowntime = prepareCharacterSheetContext(
      makeSheetInput({
        abpSummary: prepLocked.stage4.abpSummary,
        abpConfig: downtimeCfg,
      }),
    );
    expect(ctxDowntime.abp?.respec.allowed).toBe(true);
    expect(ctxDowntime.abp?.respec.policy).toBe("downtime_retrain");
    expect(ctxDowntime.abp?.respec.actionLabel).toContain("Retrain");

    const respecCfg = makeStandardAbpConfig({
      tweaks: { prowessRetrainingPolicy: "level_up_respec" },
    });
    const ctxRespec = prepareCharacterSheetContext(
      makeSheetInput({
        abpSummary: prepLocked.stage4.abpSummary,
        abpConfig: respecCfg,
      }),
    );
    expect(ctxRespec.abp?.respec.allowed).toBe(true);
    expect(ctxRespec.abp?.respec.policy).toBe("level_up_respec");
    expect(ctxRespec.abp?.respec.actionLabel).toContain("Respec");
  });

  it("keeps Summary and Combat template sections 100% free of ABP clutter and Attributes details collapsed", () => {
    const hbsPath = path.resolve(import.meta.dirname, "../../public/templates/ux-next/character-sheet.hbs");
    const hbs = fs.readFileSync(hbsPath, "utf8");

    const summaryStart = hbs.indexOf("{{#if isSummaryTab}}");
    const combatStart = hbs.indexOf("{{#if isCombatTab}}");
    const buffsStart = hbs.indexOf("{{#if isBuffsTab}}");
    const summaryBlock = hbs.slice(summaryStart, combatStart);
    const combatBlock = hbs.slice(combatStart, buffsStart);

    expect(summaryBlock.toLowerCase()).not.toContain("abp");
    expect(combatBlock.toLowerCase()).not.toContain("abp");
    expect(hbs).toContain('<details class="pf1ns-box pf1ns-abp-panel" data-abp-disclosure="true">');
    expect(hbs).not.toMatch(/<details[^>]*\bopen\b/);
    expect(hbs).not.toContain("{{{");
    expect(hbs).not.toMatch(/\bstyle\s*=/i);
    expect(hbs).not.toMatch(/\btitle\s*=/i);
  });
});

describe("Phase 4B-2: Modifier Popover ABP Labels & Shadowed / Suppressed Diagnostics", () => {
  it("normalizes all abp:* sourceTags to crisp labels and formats plain-English Big Six shadowed reasons", () => {
    expect(formatAbpSourceLabel("abp:resistance", "ABP Resistance (+3)")).toBe("ABP Resistance");
    expect(formatAbpSourceLabel("abp:deflection", "ABP Deflection (+2)")).toBe("ABP Deflection");
    expect(formatAbpSourceLabel("abp:toughening", "ABP Toughening (+1)")).toBe("ABP Toughening");
    expect(formatAbpSourceLabel("abp:prowess:str", "ABP Physical Prowess (STR)")).toBe("ABP Physical Prowess");
    expect(formatAbpSourceLabel("abp:prowess:int", "ABP Mental Prowess (INT)")).toBe("ABP Mental Prowess");
    expect(formatAbpSourceLabel("abp:weapon-attunement", "ABP Weapon Attunement (+3)")).toBe("ABP Weapon Attunement");
    expect(formatAbpSourceLabel("abp:armor-attunement", "ABP Armor Attunement (+2)")).toBe("ABP Armor Attunement");
    expect(formatAbpSourceLabel("abp:armor-attunement:clothing", "ABP Armor Attunement (Clothing +2)")).toBe("ABP Armor Attunement");
    expect(formatAbpSourceLabel("abp:legendary-ability:str", "ABP Legendary Ability (STR)")).toBe("ABP Legendary Ability");
    expect(formatAbpSourceLabel("item:cloak", "Cloak of Resistance +2")).toBe("Cloak of Resistance +2");

    const ledger = new BonusLedger([
      {
        target: "fort",
        bonusType: "resistance",
        value: 3,
        sourceTag: "abp:resistance",
        sourceLabel: "ABP Resistance (+3)",
      },
      {
        target: "fort",
        bonusType: "resistance",
        value: 2,
        sourceTag: "item:cloak_res_2",
        sourceLabel: "Cloak of Resistance +2",
      },
    ]);

    const view = buildModifierBreakdownView(ledger, "fort");
    expect(view.open).toBe(false);
    expect(view.applied).toHaveLength(1);
    expect(view.applied[0]).toMatchObject({
      label: "ABP Resistance",
      value: 3,
      formattedValue: "+3",
    });
    expect(view.shadowed).toHaveLength(1);
    expect(view.shadowed[0]).toMatchObject({
      label: "Cloak of Resistance +2",
      muted: true,
      reason: "Superseded by ABP Resistance (+3 resistance)",
    });

    // Click-to-inspect invariant preserved: hover never opens
    const closed = createModifierPopoverState();
    expect(openModifierPopover(closed, view, "hover").open).toBe(false);
    expect(toggleModifierPopover(closed, view, "click").open).toBe(true);
  });

  it("surfaces items suppressed by suppress_big_six_bonuses ONLY on matching targets and omits when ABP disabled", () => {
    const suppressCfg = makeStandardAbpConfig({
      tweaks: { bigSixItemPolicy: "suppress_big_six_bonuses" },
    });
    const prepared = preparePipelineWithAbp(10, suppressCfg, undefined, [
      {
        id: "cloak-3",
        name: "Cloak of Resistance +3",
        type: "equipment",
        rules: [
          {
            key: "FlatModifier",
            id: "cloak-res",
            selector: "allsaves",
            value: 3,
            bonusType: "resistance",
            sourceTag: "item:cloak_3",
            label: "Cloak of Resistance +3",
          },
        ],
      },
      {
        id: "ring-2",
        name: "Ring of Protection +2",
        type: "equipment",
        rules: [
          {
            key: "FlatModifier",
            id: "ring-def",
            selector: "ac",
            value: 2,
            bonusType: "deflection",
            sourceTag: "item:ring_2",
            label: "Ring of Protection +2",
          },
        ],
      },
    ]);

    const summary: AbpPipelineSummary | null = prepared.stage4.abpSummary ?? null;
    expect(summary?.suppressedBigSixItems.length).toBeGreaterThanOrEqual(2);

    const fortView = buildModifierBreakdownView(
      new BonusLedger([
        { target: "fort", bonusType: "resistance", value: 3, sourceTag: "abp:resistance", sourceLabel: "ABP Resistance (+3)" },
      ]),
      "fort",
      { abpSummary: summary },
    );
    expect(fortView.open).toBe(false);
    expect(fortView.rejected).toHaveLength(1);
    expect(fortView.rejected[0]).toMatchObject({
      label: "Cloak of Resistance +3",
      reasonCode: "abp-big-six-suppressed",
      muted: true,
    });
    // Ring of Protection affects AC, NOT Fortitude
    expect(fortView.rejected.some((r) => r.label.includes("Ring"))).toBe(false);

    const acView = buildModifierBreakdownView(
      new BonusLedger([
        { target: "ac", bonusType: "deflection", value: 2, sourceTag: "abp:deflection", sourceLabel: "ABP Deflection (+2)" },
      ]),
      "ac",
      { baseValue: 10, abpSummary: summary },
    );
    expect(acView.rejected.some((r) => r.label === "Ring of Protection +2" && r.reasonCode === "abp-big-six-suppressed")).toBe(true);
    expect(acView.rejected.some((r) => r.label.includes("Cloak"))).toBe(false);

    // Null abpSummary emits zero ABP suppressed rows
    const disabledView = buildModifierBreakdownView(new BonusLedger([]), "ac", { baseValue: 10, abpSummary: null });
    expect(disabledView.rejected).toHaveLength(0);
  });
});

describe("Phase 4B-3: GM-Only UE Loot ABP Filter, Hybrid Discounts & WBL Target", () => {
  it("keeps strict Zero-Wire isolation for non-GM and zero-impact when ABP is disabled", () => {
    const actor = makeSubsystemsActor({ totalCharacterLevel: 8 });
    const abpConfig = makeStandardAbpConfig();
    const tables = [makeMixedLootTable()];

    // Non-GM receives loot: null even when abpConfig is active
    const playerState = createSubsystemsHubState(actor, { viewerIsGm: false, abpConfig });
    const playerCtx = prepareSubsystemsHubContext(actor, playerState, {
      authorized: true,
      viewerIsGm: false,
      ueTables: tables,
      abpConfig,
    });
    expect(playerCtx.loot).toBeNull();

    // Non-GM cannot toggle lootSetFilter or rollUeLootTable
    const denied = dispatchSubsystemsHubAction(
      playerState,
      { type: "lootSetFilter", abpFilterEnabled: false },
      actor,
      { viewerIsGm: false, ueTables: tables, abpConfig },
    );
    expect(denied.ok).toBe(false);
    expect(denied.error).toBe("gm_only_loot_roller_denied");

    // GM with disabled ABP sees loot.abp === null and zero rerolling
    const gmState = createSubsystemsHubState(actor, { viewerIsGm: true });
    const disabledCtx = prepareSubsystemsHubContext(actor, gmState, {
      authorized: true,
      viewerIsGm: true,
      ueTables: tables,
      abpConfig: DEFAULT_ABP_RULES_CONFIG,
    });
    expect(disabledCtx.loot?.abp).toBeNull();

    const rollDisabled = dispatchSubsystemsHubAction(
      gmState,
      { type: "rollUeLootTable", tableId: "ue-mixed-table", rolledValue: 10 },
      actor,
      { viewerIsGm: true, ueTables: tables, abpConfig: DEFAULT_ABP_RULES_CONFIG },
    );
    expect(rollDisabled.ok).toBe(true);
    expect(rollDisabled.state.loot.lastOutcome?.result.name).toBe("Cloak of Resistance +2");
    expect(rollDisabled.state.loot.lastAbpAdjustment).toBeUndefined();
  });

  it("filters/rerolls pure Big Six items, exposes WBL targets, and sanitizes GM loot state for flags", () => {
    const actor = makeSubsystemsActor({ totalCharacterLevel: 8 });
    const standardCfg = makeStandardAbpConfig();
    const bigFourCfg = makeStandardAbpConfig({ preset: "big_four_only" });
    const noMagicCfg = makeStandardAbpConfig({ mode: "no_magic_items" });
    const mixedTable = makeMixedLootTable();
    const pureOnlyTable = makePureBigSixOnlyTable();

    // WBL targets match computeAbpWblGp (L8 CRB = 33,000 gp)
    const gmState = createSubsystemsHubState(actor, { viewerIsGm: true, abpConfig: standardCfg });
    const stdCtx = prepareSubsystemsHubContext(actor, gmState, {
      authorized: true,
      viewerIsGm: true,
      ueTables: [mixedTable],
      abpConfig: standardCfg,
    });
    expect(stdCtx.loot?.abp).toMatchObject({
      enabled: true,
      filterEnabled: true,
      weaponArmorAbpActive: true,
      partyLevel: 8,
      wblTargetGp: computeAbpWblGp(8, standardCfg),
      wblPercent: 50,
    });
    expect(stdCtx.loot?.abp?.wblTargetGp).toBe(16_500);

    const bfCtx = prepareSubsystemsHubContext(actor, gmState, {
      authorized: true,
      viewerIsGm: true,
      ueTables: [mixedTable],
      abpConfig: bigFourCfg,
    });
    expect(bfCtx.loot?.abp?.wblTargetGp).toBe(24_750);
    expect(bfCtx.loot?.abp?.wblPercent).toBe(75);
    expect(bfCtx.loot?.abp?.weaponArmorAbpActive).toBe(false);

    const nmCtx = prepareSubsystemsHubContext(actor, gmState, {
      authorized: true,
      viewerIsGm: true,
      ueTables: [mixedTable],
      abpConfig: noMagicCfg,
    });
    expect(nmCtx.loot?.abp?.wblTargetGp).toBe(0);
    expect(nmCtx.loot?.abp?.wblPercent).toBe(0);

    // Table partition separates pure Big Six rows cleanly
    const partStd = filterUeLootTableResultsForAbp(mixedTable, standardCfg);
    expect(partStd.filteredOut.map((r) => r.name)).toEqual([
      "Cloak of Resistance +2",
      "Ring of Protection +2",
      "+2 Longsword",
    ]);
    expect(partStd.kept.map((r) => r.name)).toEqual([
      "Boots of Speed",
      "Belt of Dwarvenkind",
    ]);

    // Under big_four_only (no_weapon_armor_abp), +2 Longsword is KEPT
    const partBf = filterUeLootTableResultsForAbp(mixedTable, bigFourCfg);
    expect(partBf.kept.map((r) => r.name)).toContain("+2 Longsword");
    expect(partBf.filteredOut.map((r) => r.name)).toEqual([
      "Cloak of Resistance +2",
      "Ring of Protection +2",
    ]);

    // Rolling seeded on mixedTable under ABP NEVER settles on a pure Big Six drop
    for (let seed = 1; seed <= 15; seed += 1) {
      const rolled = dispatchSubsystemsHubAction(
        gmState,
        { type: "rollUeLootTable", tableId: "ue-mixed-table", seed },
        actor,
        { viewerIsGm: true, ueTables: [mixedTable], abpConfig: standardCfg },
      );
      expect(rolled.ok).toBe(true);
      const name = rolled.state.loot.lastOutcome?.result.name;
      expect(["Boots of Speed", "Belt of Dwarvenkind"]).toContain(name);
    }

    // Table with ONLY pure Big Six items marks allEntriesFiltered gracefully
    const pureRoll = dispatchSubsystemsHubAction(
      gmState,
      { type: "rollUeLootTable", tableId: "ue-big-six-only", seed: 7, maxRerolls: 5 },
      actor,
      { viewerIsGm: true, ueTables: [pureOnlyTable], abpConfig: standardCfg },
    );
    expect(pureRoll.ok).toBe(true);
    expect(pureRoll.state.loot.lastAbpAdjustment?.allEntriesFiltered).toBe(true);
    expect(pureRoll.state.loot.lastAbpAdjustment?.filteredPureBigSix).toBe(true);

    // Flag sanitizer strips ALL loot + ABP adjustment state (Zero-Wire safe)
    const sanitized = sanitizeSubsystemsHubStateForFlag(pureRoll.state);
    expect(sanitized.loot.lastOutcome).toBeNull();
    expect(sanitized.loot.lastAbpAdjustment).toBeUndefined();
    expect(sanitized.loot.abpFilterEnabled).toBeUndefined();
  });

  it("discounts hybrid wondrous items and reprices magic weapons/armor to special-ability-only under ABP", () => {
    const standardCfg = makeStandardAbpConfig();
    const bigFourCfg = makeStandardAbpConfig({ preset: "big_four_only" });

    // Belt of Dwarvenkind: 14,900 gp - 4,000 gp (Con +2) = 10,900 gp
    const beltDiscount = evaluateAbpLootItemPricing(
      {
        name: "Belt of Dwarvenkind",
        kind: "wondrous",
        basePriceGp: 14_900,
        abilityEnhancementBonuses: { con: 2 },
      },
      standardCfg,
    );
    expect(beltDiscount).toMatchObject({
      adjustmentKind: "hybrid_discounted",
      originalPriceGp: 14_900,
      discountGp: 4_000,
      adjustedPriceGp: 10_900,
      original_book_verified: false,
    });

    // +2 Flaming Longsword (standard 18,315 gp) -> Flaming (+1 equiv = 2,000 gp) + 300 mwk + 15 base = 2,315 gp
    const flamingSword = evaluateAbpLootItemPricing(
      {
        name: "+2 Flaming Longsword",
        kind: "weapon",
        basePriceGp: 18_315,
        baseItemPriceGp: 15,
        masterworkCostGp: 300,
        baseEnhancement: 2,
        specialAbilityEquivalent: 1,
      },
      standardCfg,
    );
    expect(flamingSword).toMatchObject({
      adjustmentKind: "special_ability_only_repriced",
      originalPriceGp: 18_315,
      adjustedPriceGp: 2_315,
      strippedEnhancementBonus: 2,
      specialAbilityEquivalent: 1,
    });

    // Under big_four_only (no_weapon_armor_abp), magic weapon keeps standard 1PP price
    const flamingSwordBigFour = evaluateAbpLootItemPricing(
      {
        name: "+2 Flaming Longsword",
        kind: "weapon",
        basePriceGp: 18_315,
        baseItemPriceGp: 15,
        masterworkCostGp: 300,
        baseEnhancement: 2,
        specialAbilityEquivalent: 1,
      },
      bigFourCfg,
    );
    expect(flamingSwordBigFour.adjustmentKind).toBe("unchanged");
    expect(flamingSwordBigFour.adjustedPriceGp).toBe(18_315);

    // Rolled hybrid Belt of Dwarvenkind automatically receives discount metadata in rollUeLootTable
    const actor = makeSubsystemsActor({ totalCharacterLevel: 8 });
    const gmState = createSubsystemsHubState(actor, { viewerIsGm: true, abpConfig: standardCfg });
    const beltRoll = dispatchSubsystemsHubAction(
      gmState,
      { type: "rollUeLootTable", tableId: "ue-mixed-table", rolledValue: 95 },
      actor,
      { viewerIsGm: true, ueTables: [makeMixedLootTable()], abpConfig: standardCfg },
    );
    expect(beltRoll.ok).toBe(true);
    expect(beltRoll.state.loot.lastAbpAdjustment?.pricing).toMatchObject({
      adjustmentKind: "hybrid_discounted",
      originalPriceGp: 14_900,
      discountGp: 4_000,
      adjustedPriceGp: 10_900,
    });
  });
});

describe("Phase 4B-4: Legacy pf1 Importer ABP Redundant Big Six Alerts", () => {
  it("emits ZERO ABP_REDUNDANT_BIG_SIX alerts when targetAbpConfig is omitted or disabled", () => {
    const actor = makeLegacyPf1Actor();
    const previewDefault = previewImportMigration(actor);
    expect(previewDefault.alerts.filter((a) => a.code === "ABP_REDUNDANT_BIG_SIX")).toHaveLength(0);

    const previewDisabled = previewImportMigration(actor, {
      targetAbpConfig: DEFAULT_ABP_RULES_CONFIG,
    });
    expect(previewDisabled.alerts.filter((a) => a.code === "ABP_REDUNDANT_BIG_SIX")).toHaveLength(0);
  });

  it("emits concise info ABP_REDUNDANT_BIG_SIX alerts for equipped and owned Big Six items without mutating legacyBackup", () => {
    const actor = makeLegacyPf1Actor();
    const originalSnapshot = structuredClone(actor);
    const standardCfg = makeStandardAbpConfig();

    const preview = previewImportMigration(actor, { targetAbpConfig: standardCfg });
    const abpAlerts = preview.alerts.filter((a) => a.code === "ABP_REDUNDANT_BIG_SIX");

    // Detects Cloak (equipped), Ring (equipped), Belt (owned/unequipped), +2 Longsword, +1 Full Plate
    expect(abpAlerts.every((a) => a.severity === "info")).toBe(true);
    const flaggedNames = abpAlerts.flatMap((a) => a.itemNames);
    expect(flaggedNames).toContain("Cloak of Resistance +3");
    expect(flaggedNames).toContain("Ring of Protection +2");
    expect(flaggedNames).toContain("Belt of Giant Strength +2");
    expect(flaggedNames).toContain("+2 Longsword");
    expect(flaggedNames).toContain("+1 Full Plate");

    // Non-Big-Six items and buffs are NEVER flagged
    expect(flaggedNames).not.toContain("Boots of Speed");
    expect(flaggedNames).not.toContain("Barkskin");

    // Under big_four_only (no_weapon_armor_abp), weapons & armor are NOT flagged
    const bigFourPreview = previewImportMigration(actor, {
      targetAbpConfig: makeStandardAbpConfig({ preset: "big_four_only" }),
    });
    const bfNames = bigFourPreview.alerts
      .filter((a) => a.code === "ABP_REDUNDANT_BIG_SIX")
      .flatMap((a) => a.itemNames);
    expect(bfNames).toContain("Cloak of Resistance +3");
    expect(bfNames).toContain("Ring of Protection +2");
    expect(bfNames).toContain("Belt of Giant Strength +2");
    expect(bfNames).not.toContain("+2 Longsword");
    expect(bfNames).not.toContain("+1 Full Plate");

    // NPC actors respect abpScope: skipped under scope "pc", flagged under scope "all"
    const npcActor = { ...structuredClone(actor), type: "npc" };
    const npcPcScope = previewImportMigration(npcActor, {
      targetAbpConfig: makeStandardAbpConfig({ scope: "pc" }),
    });
    expect(npcPcScope.alerts.filter((a) => a.code === "ABP_REDUNDANT_BIG_SIX")).toHaveLength(0);
    const npcAllScope = previewImportMigration(npcActor, {
      targetAbpConfig: makeStandardAbpConfig({ scope: "all" }),
    });
    expect(npcAllScope.alerts.filter((a) => a.code === "ABP_REDUNDANT_BIG_SIX").length).toBeGreaterThan(0);

    // importPf1Actor preserves exact bit-for-bit legacyBackup and rollback
    const imported = importPf1Actor(actor, { targetAbpConfig: standardCfg });
    expect(actor).toEqual(originalSnapshot);
    expect(imported.preview.alerts.some((a) => a.code === "ABP_REDUNDANT_BIG_SIX")).toBe(true);
    const rolledBack = rollbackImportedDocument(imported.document);
    expect(rolledBack).toEqual(originalSnapshot);
  });
});
