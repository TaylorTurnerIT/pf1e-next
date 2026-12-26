import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mergeDeduplicatedItemRules, validateRuleElement } from "../../module/rules/index";
import * as itemAuthoringBarrel from "../../module/ux-next/item-authoring/index";
import * as uxNextBarrel from "../../module/ux-next/index";

class StubItemSheetV2 {
  document: any;
  options: Record<string, any>;
  isEditable: boolean;
  element: any = null;
  window: any = { content: null };
  renderCalls: any[] = [];
  tabChanges: Array<{ tab: string; group: string }> = [];

  static DEFAULT_OPTIONS = { actions: {} };
  static PARTS = {};
  static TABS: Record<string, { tabs: Array<{ id: string; label: string; identified?: boolean }>; initial?: string }> = {};

  constructor(options: Record<string, any> = {}) {
    this.options = options;
    this.document = options.document;
    this.isEditable = options.editable ?? true;
  }

  get item() {
    return this.document;
  }

  get actor() {
    return this.document?.actor ?? null;
  }

  _initializeApplicationOptions(options: Record<string, any>) {
    return { classes: [], ...options };
  }

  _configureRenderParts(_options?: any) {
    return structuredClone((this.constructor as typeof StubItemSheetV2).PARTS);
  }

  _getTabsConfig(group: string) {
    return (this.constructor as typeof StubItemSheetV2).TABS[group];
  }

  async _prepareContext(_options?: any) {
    return {};
  }

  async _preparePartContext(_partId: string, context: Record<string, any>, _options?: any) {
    return context;
  }

  render(options?: any) {
    this.renderCalls.push(options);
    return this;
  }

  changeTab(tab: string, group: string) {
    this.tabChanges.push({ tab, group });
  }
}

const HandlebarsApplicationMixinStub = <T extends new (...args: any[]) => any>(Base: T) =>
  class extends Base {};

function createMockItem(overrides: Record<string, any> = {}) {
  const state: Record<string, any> = {
    id: overrides.id ?? "item-1",
    uuid: overrides.uuid ?? "Item.item-1",
    name: overrides.name ?? "Dawnblade",
    type: overrides.type ?? "weapon",
    actor: overrides.actor ?? null,
    isOwner: overrides.isOwner ?? true,
    flags: structuredClone(overrides.flags ?? {}),
    system: {
      tag: "dawnblade",
      subType: "martial",
      identified: true,
      showIdentified: true,
      rules: [],
      changes: {},
      schema: {
        fields: {
          changes: {},
          description: { fields: { summary: {} } },
        },
      },
      ...(overrides.system ?? {}),
    },
    updates: [] as Array<Record<string, unknown>>,
  };

  if (overrides.system?.showIdentified === undefined && state.system.identified === false) {
    state.system.showIdentified = false;
  }

  state.update = vi.fn(async (data: Record<string, unknown>) => {
    state.updates.push({ ...data });
    // Apply dotted paths to mock item state so subsequent reads reflect committed data
    for (const [key, value] of Object.entries(data)) {
      if (key === "system.rules") {
        state.system.rules = structuredClone(value);
      }
      else if (key === "system.abilityType") {
        state.system.abilityType = value;
      }
      else if (key === "system.changes") {
        state.system.changes = structuredClone(value);
      }
      else if (key.startsWith("system.changes.-=")) {
        const delId = key.slice("system.changes.-=".length);
        if (state.system.changes && !Array.isArray(state.system.changes)) {
          delete state.system.changes[delId];
        }
      }
      else if (key.startsWith("system.changes.")) {
        const chId = key.slice("system.changes.".length);
        if (value === (globalThis as any)._del || value === null) {
          if (state.system.changes && !Array.isArray(state.system.changes)) {
            delete state.system.changes[chId];
          }
        }
        else if (state.system.changes && !Array.isArray(state.system.changes)) {
          state.system.changes[chId] = value;
        }
      }
      else if (key === "flags.pf1-next.rules") {
        state.flags["pf1-next"] ??= {};
        state.flags["pf1-next"].rules = structuredClone(value);
      }
      else if (key === "flags.pf1-next.legacyBackup") {
        state.flags["pf1-next"] ??= {};
        state.flags["pf1-next"].legacyBackup = structuredClone(value);
      }
    }
    return state;
  });

  return state;
}

function createMockActor(overrides: Record<string, any> = {}) {
  return {
    id: "actor-1",
    name: "Seelah",
    classes: { paladin: { level: 8 } },
    system: {
      abilities: {
        str: { mod: 3 },
        dex: { mod: 1 },
        con: { mod: 2 },
        int: { mod: 0 },
        wis: { mod: 1 },
        cha: { mod: 4 },
      },
      details: { level: { value: 8 } },
      attributes: {
        hd: { total: 8 },
        bab: { total: 8 },
      },
    },
    ...overrides,
  };
}

describe("Wave 2 — Guided Effects Tab UI (Phase 1B)", () => {
  const savedGlobals: Record<string, unknown> = {};
  let ItemSheetPF: any;
  let PhysicalItemSheetPF: any;
  let EFFECT_PALETTE_CARDS: any;
  let buildLegacyConversionUpdatePayload: any;
  let idCounter = 0;

  beforeAll(async () => {
    const g = globalThis as Record<string, unknown>;
    for (const key of ["foundry", "game", "_loc", "_del", "pf1", "CONFIG"]) {
      savedGlobals[key] = g[key];
    }

    g._loc = (k: string) => k;
    g._del = { __foundryDel: true };
    g.game = {
      user: { isGM: true },
      settings: { get: () => false },
    };
    g.CONFIG = {
      Item: { typeLabels: {} },
      ActiveEffect: { typeLabels: {} },
      ux: { TextEditor: { enrichHTML: async (s: string) => s } },
    };
    g.pf1 = {
      const: { chargeSharingItems: new Set(["feat", "equipment", "weapon"]) },
      config: {
        abilityTypes: {
          ex: { short: "Ex", long: "Extraordinary" },
          su: { short: "Su", long: "Supernatural" },
          sp: { short: "Sp", long: "Spell-Like" },
        },
        limitedUsePeriods: {},
        limitedUsePeriodOrder: [],
        distanceUnits: {},
        measureUnitsShort: { m: "m", ft: "ft" },
        weightUnitsShort: { kg: "kg", lbs: "lbs" },
        currency: { base: "gp", standard: "gp", standardRate: 1 },
        bonusTypes: {},
        changeFlags: {},
        contextNoteCategories: {},
        auraStrengths: {},
        spellSchools: {},
        unequippableLoot: new Set(),
      },
      settings: { distance: { metric: false }, weight: { metric: false } },
      registry: { materials: new Map(), conditions: new Map(), scriptCalls: [] },
      utils: {
        i18n: { sortCollator: new Intl.Collator("en") },
        internal: {},
        currency: { types: () => ({ gp: "gp" }), format: () => "0 gp", merge: () => 0 },
      },
    };
    g.foundry = {
      applications: {
        api: { HandlebarsApplicationMixin: HandlebarsApplicationMixinStub },
        sheets: { ItemSheetV2: StubItemSheetV2 },
      },
      utils: {
        isEmpty: (obj: any) => !obj || (typeof obj === "object" && Object.keys(obj).length === 0),
        deepClone: (v: any) => structuredClone(v),
        randomID: () => `rnd${++idCounter}`,
      },
    };

    // @ts-expect-error -- Foundry .mjs runtime module without standalone .d.mts
    const itemSheetMod = await import("../../module/applications/item/abstract/item-sheet.mjs");
    // @ts-expect-error -- Foundry .mjs runtime module without standalone .d.mts
    const physicalSheetMod = await import("../../module/applications/item/abstract/physical-item-sheet.mjs");
    ItemSheetPF = itemSheetMod.ItemSheetPF;
    EFFECT_PALETTE_CARDS = itemSheetMod.EFFECT_PALETTE_CARDS;
    buildLegacyConversionUpdatePayload = itemSheetMod.buildLegacyConversionUpdatePayload;
    PhysicalItemSheetPF = physicalSheetMod.PhysicalItemSheetPF;
  });

  afterAll(() => {
    const g = globalThis as Record<string, unknown>;
    for (const [key, val] of Object.entries(savedGlobals)) {
      if (val === undefined) delete g[key];
      else g[key] = val;
    }
  });

  describe("1. Barrel Exports", () => {
    it("re-exports magic-item-forge from module/ux-next/item-authoring/index.ts", () => {
      expect(typeof itemAuthoringBarrel.createInitialForgeState).toBe("function");
      expect(typeof itemAuthoringBarrel.evaluateForgeState).toBe("function");
      expect(typeof itemAuthoringBarrel.buildForgeItemUpdate).toBe("function");
      expect(typeof itemAuthoringBarrel.filterSpecialAbilities).toBe("function");
      expect(typeof itemAuthoringBarrel.compileEffectDraftToRule).toBe("function");
    });

    it("exports item-authoring cleanly from module/ux-next/index.ts without symbol collisions", () => {
      expect(typeof uxNextBarrel.itemAuthoring.createInitialForgeState).toBe("function");
      expect(typeof uxNextBarrel.compileEffectDraftToRule).toBe("function");
      expect(typeof uxNextBarrel.buildForgeItemUpdate).toBe("function");
      expect(typeof uxNextBarrel.formatTargetLabel).toBe("function");
      expect(typeof uxNextBarrel.formatAuthoringTargetLabel).toBe("function");
      expect(typeof uxNextBarrel.formatBonusTypeLabel).toBe("function");
      expect(typeof uxNextBarrel.formatAuthoringBonusTypeLabel).toBe("function");
    });
  });

  describe("2. Template Registration & Design-Idiom Hygiene", () => {
    const rootDir = path.resolve(process.cwd());
    const baseSheetHbs = fs.readFileSync(
      path.join(rootDir, "public/templates/items/base-item-sheet.hbs"),
      "utf8",
    );
    const effectsHbs = fs.readFileSync(
      path.join(rootDir, "public/templates/items/parts/item-effects.hbs"),
      "utf8",
    );

    it("registers both effects and forge application parts in base-item-sheet.hbs", () => {
      expect(baseSheetHbs).toContain('<template data-application-part="effects"></template>');
      expect(baseSheetHbs).toContain('<template data-application-part="forge"></template>');
    });

    it("enforces zero style=, zero raw title=, zero name= on inputs, zero triple-stash, and zero dev text leaks in item-effects.hbs", () => {
      const stripped = effectsHbs
        .replaceAll(/\{\{!--[\s\S]*?--\}\}/g, "")
        .replaceAll(/\{\{![\s\S]*?\}\}/g, "");

      expect(stripped).not.toMatch(/(?<![a-zA-Z0-9-])style\s*=/i);
      expect(stripped).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
      expect(stripped).not.toMatch(/(?<![a-zA-Z0-9-])name\s*=/i);
      expect(stripped).not.toMatch(/\{\{\{[\s\S]*?\}\}\}/);
      expect(stripped).not.toContain("original_book_verified");
      expect(stripped).not.toContain("legacyBackup");
      expect(stripped).not.toContain("Valid RAW");
      expect(stripped).not.toContain("RAW Legal");
      expect(stripped).toContain('role="switch"');
      expect(stripped).toContain("aria-pressed=");
      expect(stripped).toContain("pf1n-auth-link-btn");
      expect(stripped).toContain("Use custom formula");
    });

    it("wires every data-action in item-effects.hbs to a real handler in ItemSheetPF.DEFAULT_OPTIONS.actions", () => {
      const actions = ItemSheetPF.DEFAULT_OPTIONS.actions;
      const matches = [...effectsHbs.matchAll(/\bdata-action\s*=\s*"([^"]+)"/g)];
      expect(matches.length).toBeGreaterThan(0);

      for (const match of matches) {
        const actionName = match[1]!;
        expect(actions[actionName], `Unwired data-action="${actionName}"`).toBeTypeOf("function");
      }
    });
  });

  describe("3. Eligibility, Tab Preservation & initialTab Routing", () => {
    it("mounts effects part and tab on eligible item types while preserving changes tab", () => {
      for (const type of ["weapon", "equipment", "feat", "buff", "race", "class", "implant", "attack", "loot"]) {
        const item = createMockItem({ type, system: { subType: type === "loot" ? "misc" : "feat" } });
        const sheet = new ItemSheetPF({ document: item });

        const tabsConfig = sheet._getTabsConfig("primary");
        const effectsTab = tabsConfig.tabs.find((t: any) => t.id === "effects");
        const changesTab = tabsConfig.tabs.find((t: any) => t.id === "changes");

        expect(effectsTab, `Missing effects tab on ${type}`).toBeDefined();
        expect(effectsTab.label).toBe("Effects");
        expect(effectsTab.identified).toBe(true);
        expect(changesTab, `Missing changes tab on ${type}`).toBeDefined();

        const parts = sheet._configureRenderParts();
        expect(parts.effects).toBeDefined();
        expect(parts.effects.template).toBe("systems/pf1-next/templates/items/parts/item-effects.hbs");
      }
    });

    it("excludes effects tab and part on container, spellcasting, and skill items", () => {
      for (const type of ["container", "spellcasting", "skill"]) {
        const item = createMockItem({ type });
        const sheet = new ItemSheetPF({ document: item });

        const tabsConfig = sheet._getTabsConfig("primary");
        expect(tabsConfig.tabs.some((t: any) => t.id === "effects")).toBe(false);

        const parts = sheet._configureRenderParts();
        expect(parts.effects).toBeUndefined();
      }
    });

    it("routes initialTab option to effects or forge when eligible and ignores invalid targets", () => {
      const featItem = createMockItem({ type: "feat" });
      const featToEffects = new ItemSheetPF({ document: featItem, initialTab: "effects" });
      expect(featToEffects._getTabsConfig("primary").initial).toBe("effects");

      const featToForge = new ItemSheetPF({ document: featItem, initialTab: "forge" });
      expect(featToForge._getTabsConfig("primary").initial).toBe("description");

      const weaponItem = createMockItem({ type: "weapon" });
      const weaponToForge = new ItemSheetPF({ document: weaponItem, initialTab: "forge" });
      expect(weaponToForge._getTabsConfig("primary").initial).toBe("forge");

      const armorItem = createMockItem({ type: "equipment", system: { subType: "armor" } });
      const armorToForge = new ItemSheetPF({ document: armorItem, initialTab: "forge" });
      expect(armorToForge._getTabsConfig("primary").initial).toBe("forge");

      const wondrousItem = createMockItem({ type: "equipment", system: { subType: "wondrous" } });
      const wondrousToForge = new ItemSheetPF({ document: wondrousItem, initialTab: "forge" });
      expect(wondrousToForge._getTabsConfig("primary").initial).toBe("description");
    });

    it("gates passive modifier cards on spell, consumable, and ammo items", () => {
      for (const type of ["spell", "consumable", "ammo"]) {
        const item = createMockItem({ type });
        const sheet = new ItemSheetPF({ document: item });
        const ctx: Record<string, any> = {};
        sheet._prepareEffectsContext(ctx, {});

        expect(ctx.effectsTab.isPassiveGated).toBe(true);
        expect(ctx.effectsTab.paletteCards.map((c: any) => c.cardKind)).toEqual(["activated-power"]);
      }
    });
  });

  describe("4. Unidentified Physical Item Security", () => {
    it("strips effects, forge, changes, and advanced parts and tabs when non-GM views an unidentified item", () => {
      const prevGM = (globalThis as any).game.user.isGM;
      try {
        (globalThis as any).game.user.isGM = false;
        const item = createMockItem({
          type: "weapon",
          system: {
            identified: false,
            showIdentified: false,
            rules: [
              { id: "forge:weapon:flaming", key: "DamageDice", selector: "item:damage", diceNumber: 1, dieSize: "d6", damageType: "fire", category: "elemental" },
            ],
          },
        });

        const sheet = new PhysicalItemSheetPF({ document: item, initialTab: "effects" });
        // Simulate subclass with a forge part registered
        const baseConfigure = sheet._configureRenderParts.bind(sheet);
        const origParts = PhysicalItemSheetPF.PARTS;
        PhysicalItemSheetPF.PARTS = { ...origParts, forge: { template: "systems/pf1-next/templates/items/parts/item-forge.hbs" } };
        try {
          const parts = baseConfigure();
          expect(parts.effects).toBeUndefined();
          expect(parts.forge).toBeUndefined();
          expect(parts.changes).toBeUndefined();
          expect(parts.advanced).toBeUndefined();
        }
        finally {
          PhysicalItemSheetPF.PARTS = origParts;
        }

        const tabs = sheet._getTabsConfig("primary");
        expect(tabs.tabs.some((t: any) => t.id === "effects")).toBe(false);
        expect(tabs.tabs.some((t: any) => t.id === "changes")).toBe(false);
        expect(tabs.tabs.some((t: any) => t.id === "advanced")).toBe(false);
        expect(tabs.initial).toBe("description");
      }
      finally {
        (globalThis as any).game.user.isGM = prevGM;
      }
    });

    it("keeps effects and forge parts visible for GM even on unidentified physical items", () => {
      (globalThis as any).game.user.isGM = true;
      const item = createMockItem({
        type: "weapon",
        system: { identified: false, showIdentified: false },
      });
      const sheet = new PhysicalItemSheetPF({ document: item });
      const parts = sheet._configureRenderParts();
      expect(parts.effects).toBeDefined();
    });
  });

  describe("5. Context Prep: Unowned Symbolic Preview, Owned Live Preview, Silence-When-Valid & Locking", () => {
    const chaSacredAcRule = {
      id: "eff-sacred-ac",
      key: "FlatModifier",
      selector: "ac",
      value: "@abilities.cha.mod",
      bonusType: "sacred",
      abilitySource: "cha",
      abilityDerivation: "typedFromAbility",
    };

    it("renders symbolic previews (+CHA) on unowned/isolated items instead of fake +0", () => {
      const unowned = createMockItem({
        type: "feat",
        actor: null,
        system: { abilityType: "su", rules: [chaSacredAcRule], changes: {} },
      });
      const sheet = new ItemSheetPF({ document: unowned });
      const ctx: Record<string, any> = {};
      sheet._prepareEffectsContext(ctx, {});

      expect(ctx.effectsTab.isolated).toBe(true);
      expect(ctx.effectsTab.hasLegacyChanges).toBe(false);
      expect(ctx.effectsTab.showAbilityTypePicker).toBe(true);
      expect(ctx.effectsTab.rows).toHaveLength(1);
      expect(ctx.effectsTab.rows[0].isSymbolic).toBe(true);
      expect(ctx.effectsTab.rows[0].badgeText).toBe("+CHA");
      expect(ctx.effectsTab.rows[0].sentence).toContain("Charisma mod");
      expect(ctx.effectsTab.rows[0].sentence).not.toContain("+0");
      expect(ctx.effectsTab.rows[0].hasWarnings).toBe(false);
    });

    it("renders live evaluated previews (+4) on actor-owned items", () => {
      const owned = createMockItem({
        type: "feat",
        actor: createMockActor(),
        system: { rules: [chaSacredAcRule], changes: {} },
      });
      const sheet = new ItemSheetPF({ document: owned });
      const ctx: Record<string, any> = {};
      sheet._prepareEffectsContext(ctx, {});

      expect(ctx.effectsTab.isolated).toBe(false);
      expect(ctx.effectsTab.rows[0].isSymbolic).toBe(false);
      expect(ctx.effectsTab.rows[0].badgeText).toBe("+4");
      expect(ctx.effectsTab.rows[0].sentence).toContain("(+4)");
      expect(ctx.effectsTab.rows[0].hasWarnings).toBe(false);
    });

    it("locks all authoring controls and blocks mutations when !isSafeEditable", async () => {
      const lockedItem = createMockItem({
        type: "feat",
        system: { _pending: { migration: true }, rules: [chaSacredAcRule] },
      });
      const sheet = new ItemSheetPF({ document: lockedItem, editable: true });
      expect(sheet.isSafeEditable).toBe(false);

      const ctx: Record<string, any> = {};
      sheet._prepareEffectsContext(ctx, {});
      expect(ctx.effectsTab.editable).toBe(false);
      expect(ctx.effectsTab.rows[0].canEdit).toBe(false);

      await ItemSheetPF._onAddEffectCard.call(sheet, {}, { dataset: { cardKind: "bonus" } });
      await ItemSheetPF._onToggleEffectMute.call(sheet, {}, { dataset: { effectIndex: "0" } });
      await ItemSheetPF._onDuplicateEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      await ItemSheetPF._onDeleteEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      await ItemSheetPF._onSaveEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      await sheet._onChange({}, { dataset: { effectIndex: "0", effectField: "bonusType" }, value: "insight" });

      expect(lockedItem.update).not.toHaveBeenCalled();
    });
  });

  describe("6. Adding All 10 Effect Cards + Player Choice Prompt & Row Actions", () => {
    it("adds every card kind from the palette as a validated PF1RuleElementSource", async () => {
      const item = createMockItem({ type: "feat", system: { rules: [] } });
      const sheet = new ItemSheetPF({ document: item });

      expect(EFFECT_PALETTE_CARDS).toHaveLength(11);

      for (let i = 0; i < EFFECT_PALETTE_CARDS.length; i += 1) {
        const card = EFFECT_PALETTE_CARDS[i]!;
        await ItemSheetPF._onAddEffectCard.call(sheet, {}, { dataset: { cardKind: card.cardKind } });
        expect(item.system.rules, `Card "${card.cardKind}" failed to add`).toHaveLength(i + 1);
        const added = item.system.rules[i];
        expect(added.id).toMatch(/^eff-/);
        expect(validateRuleElement(added).valid).toBe(true);
      }
    });

    it("supports expand/collapse, mute/unmute, duplicate, and delete actions", async () => {
      const item = createMockItem({
        type: "equipment",
        system: {
          subType: "wondrous",
          rules: [{ id: "eff-1", key: "FlatModifier", selector: "ac", value: 2, bonusType: "deflection" }],
        },
      });
      const sheet = new ItemSheetPF({ document: item });

      // Expand & collapse
      ItemSheetPF._onToggleEffectRow.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(sheet._getEffectsUiState().expandedIndex).toBe(0);
      ItemSheetPF._onToggleEffectRow.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(sheet._getEffectsUiState().expandedIndex).toBeNull();

      // Mute & unmute
      await ItemSheetPF._onToggleEffectMute.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(item.system.rules[0].ignored).toBe(true);
      await ItemSheetPF._onToggleEffectMute.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(Boolean(item.system.rules[0].ignored)).toBe(false);

      // Duplicate
      await ItemSheetPF._onDuplicateEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(item.system.rules).toHaveLength(2);
      expect(item.system.rules[1].id).not.toBe(item.system.rules[0].id);

      // Delete
      await ItemSheetPF._onDeleteEffect.call(sheet, {}, { dataset: { effectIndex: "1" } });
      expect(item.system.rules).toHaveLength(1);
    });
  });

  describe("7. Nameless Draft Commit, Validation & flags['pf1-next'].rules Reconciliation", () => {
    it("buffers nameless input edits without calling item.update until Save, validates syntax, and reconciles stale flag rules", async () => {
      const staleFlagRule = {
        id: "legacy-flag-ac",
        key: "FlatModifier",
        selector: "ac",
        value: 1,
        bonusType: "deflection",
      };
      const item = createMockItem({
        type: "equipment",
        system: { subType: "wondrous", rules: [] },
        flags: { "pf1-next": { rules: [staleFlagRule] } },
      });
      const sheet = new ItemSheetPF({ document: item });

      // Expand row 0 (sourced from flags["pf1-next"].rules)
      ItemSheetPF._onToggleEffectRow.call(sheet, {}, { dataset: { effectIndex: "0" } });

      // Mutate nameless draft fields: switch to custom formula with invalid syntax first
      ItemSheetPF._onSetEffectValueMode.call(sheet, {}, { dataset: { effectIndex: "0", valueMode: "custom-formula" } });
      await sheet._onChange({}, {
        dataset: { effectIndex: "0", effectField: "value.formula" },
        value: "1 + * 2",
      });
      expect(item.update).not.toHaveBeenCalled();

      // Saving an invalid draft is blocked and surfaces an error
      await ItemSheetPF._onSaveEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(item.update).not.toHaveBeenCalled();
      expect(sheet._getEffectsUiState().errorsByIndex.get(0)?.length).toBeGreaterThan(0);

      // Fix draft to valid fixed +3 sacred bonus to AC and commit
      ItemSheetPF._onSetEffectValueMode.call(sheet, {}, { dataset: { effectIndex: "0", valueMode: "fixed" } });
      await sheet._onChange({}, { dataset: { effectIndex: "0", effectField: "value.fixed" }, value: "3" });
      await sheet._onChange({}, { dataset: { effectIndex: "0", effectField: "bonusType" }, value: "sacred" });
      expect(item.update).not.toHaveBeenCalled();

      await ItemSheetPF._onSaveEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(item.update).toHaveBeenCalledTimes(1);

      const payload = item.updates[0]!;
      expect(payload["system.rules"]).toHaveLength(1);
      expect((payload["system.rules"] as any[])[0]).toMatchObject({
        id: "legacy-flag-ac",
        key: "FlatModifier",
        selector: "ac",
        value: 3,
        bonusType: "sacred",
      });
      // Reconciled flags["pf1-next"].rules so stale flag rule can NEVER shadow the edit
      expect(payload["flags.pf1-next.rules"]).toEqual([]);

      // Confirm mergeDeduplicatedItemRules sees the edited value (+3 sacred), not the stale flag (+1 deflection)
      const effective = mergeDeduplicatedItemRules(item as any);
      expect(effective).toHaveLength(1);
      expect((effective[0] as any).value).toBe(3);
      expect((effective[0] as any).bonusType).toBe("sacred");
    });
  });

  describe("8. Read-Only 'From Forge' Rows & Jump to Forge", () => {
    it("marks forge:* rules read-only, blocks inline mutations, and routes editInForge to the forge tab", async () => {
      const forgeRule = {
        id: "forge:weapon:flaming",
        sourceTag: "forge:weapon:flaming",
        key: "DamageDice",
        selector: "item:damage",
        diceNumber: 1,
        dieSize: "d6",
        damageType: "fire",
        category: "elemental",
        multiplyOnCrit: false,
      };
      const weapon = createMockItem({
        type: "weapon",
        system: { rules: [forgeRule] },
      });
      const sheet = new ItemSheetPF({ document: weapon });

      const ctx: Record<string, any> = {};
      sheet._prepareEffectsContext(ctx, {});
      expect(ctx.effectsTab.rows).toHaveLength(1);
      const row = ctx.effectsTab.rows[0];
      expect(row.isFromForge).toBe(true);
      expect(row.railClass).toBe("rail-forge");
      expect(row.canEdit).toBe(false);
      expect(row.canOpenForge).toBe(true);

      // Inline mutations on From Forge rows are strictly blocked
      ItemSheetPF._onToggleEffectRow.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(sheet._getEffectsUiState().expandedIndex).toBeNull();
      await ItemSheetPF._onToggleEffectMute.call(sheet, {}, { dataset: { effectIndex: "0" } });
      await ItemSheetPF._onDuplicateEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      await ItemSheetPF._onDeleteEffect.call(sheet, {}, { dataset: { effectIndex: "0" } });
      expect(weapon.update).not.toHaveBeenCalled();

      // Jump to Forge switches tab cleanly
      ItemSheetPF._onEditInForge.call(sheet, {}, {});
      expect(sheet.tabChanges).toEqual([{ tab: "forge", group: "primary" }]);
    });
  });

  describe("9. Atomic Legacy Changes Conversion", () => {
    it("converts valid legacy changes, snapshots legacyBackup, deletes converted IDs, and keeps unconvertible changes", async () => {
      const item = createMockItem({
        type: "equipment",
        name: "Cloak of Resistance +2",
        system: {
          subType: "wondrous",
          tag: "cloakOfResistance2",
          rules: [],
          changes: {
            chg1: { _id: "chg1", formula: "2", target: "allSavingThrows", type: "resist", operator: "add" },
            chgBad: { _id: "chgBad", formula: "", target: "ac", type: "deflection", operator: "add" },
          },
        },
      });
      const sheet = new ItemSheetPF({ document: item });

      const beforeCtx: Record<string, any> = {};
      sheet._prepareEffectsContext(beforeCtx, {});
      expect(beforeCtx.effectsTab.hasLegacyChanges).toBe(true);
      expect(beforeCtx.effectsTab.legacyChangesCount).toBe(2);

      // Verify payload shape
      const { conversion, updateData } = buildLegacyConversionUpdatePayload(item);
      expect(conversion.convertedChangeIds).toEqual(["chg1"]);
      expect(conversion.remainingLegacyChanges).toHaveLength(1);
      expect(updateData["flags.pf1-next.legacyBackup"]).toMatchObject({
        itemName: "Cloak of Resistance +2",
        originalBookVerified: false,
      });

      // Execute sheet action
      await ItemSheetPF._onConvertLegacyChanges.call(sheet, {}, {});
      expect(item.update).toHaveBeenCalledTimes(1);
      expect(item.system.rules).toHaveLength(1);
      expect(validateRuleElement(item.system.rules[0]).valid).toBe(true);
      // Converted change deleted, unconvertible change preserved
      expect(item.system.changes.chg1).toBeUndefined();
      expect(item.system.changes.chgBad).toBeDefined();
      expect(item.flags["pf1-next"].legacyBackup.originalChanges).toHaveLength(2);
    });
  });
});
