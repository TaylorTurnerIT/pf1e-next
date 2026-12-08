import { describe, expect, it } from "vitest";
import {
  CHARACTER_SHEET_TEMPLATE,
  computeNeededConcentrationRolls,
  createCharacterSheetUiState,
  prepareCharacterSheetContext,
  setCharacterSheetTab,
  toggleConcentrationPanel,
  toggleConditionsExpanded,
  toggleHeaderSidebar,
  toggleInspectedStat,
  type PrepareCharacterSheetInput,
} from "../../module/ux-next/sheets/character-sheet";

function makeSampleInput(
  overrides?: Partial<PrepareCharacterSheetInput>,
): PrepareCharacterSheetInput {
  return {
    name: "Seelah of Kenabres",
    raceName: "Human",
    subtypes: ["Humanoid", "Human"],
    classSummary: "Paladin 12",
    level: 12,
    alignment: "Lawful Good",
    deity: "Iomedae",
    speedLandFt: 30,
    xpCurrent: 248000,
    xpMax: 315000,
    hpCurrent: 124,
    hpMax: 136,
    hpTemp: 0,
    hpNonlethal: 0,
    ac: 31,
    acTouch: 16,
    acFlatFooted: 29,
    fort: 19,
    ref: 12,
    will: 17,
    initiative: 3,
    bab: 12,
    cmb: 18,
    cmd: 34,
    cmdFlatFooted: 32,
    meleeAttackBonus: 18,
    rangedAttackBonus: 13,
    abilities: [
      { key: "str", labelShort: "STR", total: 22, mod: 6 },
      { key: "dex", labelShort: "DEX", total: 12, mod: 1 },
      { key: "con", labelShort: "CON", total: 16, mod: 3 },
      { key: "int", labelShort: "INT", total: 10, mod: 0 },
      { key: "wis", labelShort: "WIS", total: 14, mod: 2 },
      { key: "cha", labelShort: "CHA", total: 20, mod: 5 },
    ],
    skills: [
      { key: "dip", name: "Diplomacy", total: 20, ranks: 12, classSkill: true, pinned: true },
      { key: "per", name: "Perception", total: 14, ranks: 12, pinned: true },
      { key: "sen", name: "Sense Motive", total: 16, ranks: 11, classSkill: true, pinned: true },
      { key: "kpl", name: "Knowledge (Planes)", total: 8, ranks: 5, classSkill: true, trainedOnly: true },
      { key: "clm", name: "Climb", total: -1, ranks: 0 },
    ],
    conditions: [
      { id: "bleed", label: "Bleed", active: false },
      { id: "shaken", label: "Shaken", active: true },
      { id: "blinded", label: "Blinded", active: false },
    ],
    buffs: [
      {
        id: "buff-haste",
        name: "Haste",
        category: "spell",
        durationLabel: "9 rds",
        casterLevel: 12,
        active: true,
        summaryTags: ["+1 Atk", "+1 Dodge AC", "+30 ft"],
      },
      {
        id: "buff-barkskin",
        name: "Barkskin",
        category: "spell",
        durationLabel: "110 min",
        casterLevel: 12,
        active: true,
        summaryTags: ["+3 Nat Armor Enh"],
      },
    ],
    spellbooks: [
      {
        id: "primary",
        label: "Paladin",
        casterLevel: 9,
        concentrationBonus: 14,
        spells: [
          {
            id: "sp-bless-weapon",
            name: "Bless Weapon",
            level: 1,
            school: "Transmutation",
            actionType: "Standard",
            components: "V, S",
            prepared: 2,
            maxPrepared: 2,
            dc: 16,
          },
          {
            id: "sp-holy-sword",
            name: "Holy Sword",
            level: 4,
            school: "Evocation",
            actionType: "Standard",
            components: "V, S",
            prepared: 1,
            maxPrepared: 1,
            dc: 19,
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe("PF1e-Next Merged Alt-Sheet Character Sheet", () => {
  it("prepares the Summary dashboard with XP progress, boxed vitals, abilities, and pinned skills", () => {
    const ctx = prepareCharacterSheetContext(makeSampleInput());
    expect(CHARACTER_SHEET_TEMPLATE).toBe("systems/pf1-next/templates/ux-next/character-sheet.hbs");
    expect(ctx.isSummaryTab).toBe(true);
    expect(ctx.monogram).toBe("SK");
    expect(ctx.xpPct).toBe(79);
    expect(ctx.hp.status).toBe("healthy");
    expect(ctx.defenses.ac).toBe(31);
    expect(ctx.defenses.fortFormatted).toBe("+19");
    expect(ctx.abilities).toHaveLength(6);
    expect(ctx.summarySkills.map((s) => s.name)).toContain("Diplomacy");
    expect(ctx.summarySkills.map((s) => s.name)).not.toContain("Climb");
  });

  it("supports Alt-Sheet sidebar header mode, tab switching, conditions collapse, and stat inspection", () => {
    let ui = createCharacterSheetUiState();
    ui = toggleHeaderSidebar(ui);
    ui = setCharacterSheetTab(ui, "buffs");
    ui = toggleConditionsExpanded(ui);
    ui = toggleInspectedStat(ui, "ac");

    const ctx = prepareCharacterSheetContext(makeSampleInput({ uiState: ui }));
    expect(ctx.headerSidebar).toBe(true);
    expect(ctx.isBuffsTab).toBe(true);
    expect(ctx.conditionsExpanded).toBe(false);
    expect(ctx.inspectedStatKey).toBe("ac");
    expect(ctx.activeConditions).toHaveLength(1);
    expect(ctx.activeBuffCount).toBe(2);

    ui = toggleInspectedStat(ui, "ac");
    expect(ui.inspectedStatKey).toBeNull();
  });

  it("computes PF1e RAW Needed Concentration Rolls and toggles the Spells concentration panel", () => {
    const rows = computeNeededConcentrationRolls(14, 4);
    const defensive = rows.find((r) => r.label === "Defensive Casting");
    const weather = rows.find((r) => r.label.startsWith("Weather"));

    expect(defensive).toBeDefined();
    expect(defensive!.dc).toBe(23);
    expect(defensive!.rollNeeded).toBe(9);
    expect(weather!.alwaysSucceeds).toBe(true);
    expect(weather!.display).toBe("Always succeeds");

    const ui = toggleConcentrationPanel(setCharacterSheetTab(createCharacterSheetUiState(), "spells"));
    const ctx = prepareCharacterSheetContext(makeSampleInput({ uiState: ui }));
    expect(ctx.isSpellsTab).toBe(true);
    expect(ctx.concentrationOpen).toBe(true);
    expect(ctx.activeSpellbook?.rangeCloseFt).toBe(45);
    expect(ctx.activeSpellbook?.rangeMediumFt).toBe(190);
    expect(ctx.activeSpellbook?.rangeLongFt).toBe(760);
  });

  it("applies Alt-Sheet familiar master-ranks skill linking when familiarLinkMode is enabled", () => {
    const ui = createCharacterSheetUiState({ familiarLinkMode: "familiar" });
    const ctx = prepareCharacterSheetContext(
      makeSampleInput({
        uiState: ui,
        skills: [
          { key: "per", name: "Perception", total: 4, ranks: 0, classSkill: true, masterRanks: 10 },
        ],
      }),
    );
    expect(ctx.allSkills[0]!.ranks).toBe(10);
    expect(ctx.allSkills[0]!.totalFormatted).toBe("+17");
    expect(ctx.allSkills[0]!.usedMasterRanks).toBe(true);
  });
});
