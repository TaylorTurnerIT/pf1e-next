import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { validateRuleElement } from "../../module/rules";
import type { PF1RuleElementSource } from "../../module/engine/types";

/**
 * Minimal Foundry ApplicationV2 / ItemSheetV2 / Document stubs so
 * WeaponSheetPF, EquipmentSheetPF, and ItemCreateDialog execute headlessly in Node/Vitest.
 */
class StubApplicationV2 {
  static DEFAULT_OPTIONS = {};
  static PARTS = {};
  static TABS = {};
  options: Record<string, any>;
  id: string;
  element: any = null;
  window: any = { content: null };
  tabGroups: Record<string, string> = {};
  renderCalls: unknown[] = [];

  constructor(options: Record<string, any> = {}) {
    this.options = this._initializeApplicationOptions({ ...options });
    this.id = this.options.id ?? "stub-app";
  }

  _initializeApplicationOptions(options: Record<string, any>) {
    options.classes = [...(options.classes ?? [])];
    return options;
  }

  _getTabsConfig(group: string) {
    const ctor = this.constructor as typeof StubApplicationV2;
    const base = (ctor.TABS as Record<string, any>)?.[group];
    return base ? { ...base, tabs: [...base.tabs] } : { tabs: [] };
  }

  _configureRenderParts(_options: Record<string, any> = {}) {
    const ctor = this.constructor as typeof StubApplicationV2;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(ctor.PARTS ?? {})) {
      out[k] = { ...(v as object) };
    }
    return out;
  }

  async _prepareContext(_options: Record<string, any> = {}) {
    return {};
  }

  async _preparePartContext(_partId: string, context: Record<string, any>, _options: Record<string, any> = {}) {
    return context;
  }

  async _onRender(_context: Record<string, any>, _options: Record<string, any>) {}
  _onChangeForm(_formConfig: Record<string, any>, _event: Event) {}
  _onClose(_options?: Record<string, any>) {}

  async render(options: Record<string, any> = {}) {
    this.renderCalls.push(options);
    return this;
  }

  async close(options: Record<string, any> = {}) {
    this._onClose(options);
    return this;
  }
}

class StubItemSheetV2 extends StubApplicationV2 {
  document: any;
  constructor(options: Record<string, any> = {}) {
    super(options);
    this.document = options.document;
  }
  get item() {
    return this.document;
  }
  get actor() {
    return this.document?.actor ?? null;
  }
  get isEditable() {
    return this.options.editable ?? true;
  }
}

function deepMerge(target: Record<string, any>, source: Record<string, any>): Record<string, any> {
  const out = structuredClone(target ?? {});
  for (const [k, v] of Object.entries(source ?? {})) {
    if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    }
    else {
      out[k] = structuredClone(v);
    }
  }
  return out;
}

function expandDotObject(flat: Record<string, unknown>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, val] of Object.entries(flat ?? {})) {
    const parts = key.split(".");
    let cur = result;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]!;
      if (!cur[seg] || typeof cur[seg] !== "object") cur[seg] = {};
      cur = cur[seg];
    }
    cur[parts[parts.length - 1]!] = val;
  }
  return result;
}

function applyDotUpdate(doc: Record<string, any>, updateData: Record<string, unknown>) {
  for (const [dotPath, value] of Object.entries(updateData)) {
    const parts = dotPath.split(".");
    let cur = doc;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]!;
      if (!cur[seg] || typeof cur[seg] !== "object") cur[seg] = {};
      cur = cur[seg];
    }
    const last = parts[parts.length - 1]!;
    if (last.startsWith("-=")) {
      delete cur[last.slice(2)];
    }
    else {
      cur[last] = structuredClone(value);
    }
  }
}

function makeMockWeaponItem(overrides: Record<string, any> = {}) {
  const item: Record<string, any> = {
    id: "wpn-longsword",
    uuid: "Item.wpn-longsword",
    name: "Longsword",
    type: "weapon",
    isOwner: true,
    actor: null,
    system: {
      subType: "martial",
      weaponSubtype: "1h",
      masterwork: false,
      enh: null,
      cl: null,
      aura: { school: "" },
      price: { base: 15, unit: "gp" },
      weight: { value: 4 },
      damageTypes: ["slashing"],
      properties: new Set<string>(),
      material: { base: { value: "steel" }, normal: { value: "" }, addon: [] },
      mods: {},
      rules: [],
      showIdentified: true,
      identified: true,
      schema: { fields: { changes: {} } },
      ...(overrides.system ?? {}),
    },
    flags: structuredClone(overrides.flags ?? {}),
    updateCalls: [] as Record<string, unknown>[],
    async update(data: Record<string, unknown>) {
      item.updateCalls.push(structuredClone(data));
      applyDotUpdate(item, data);
      return item;
    },
  };
  return item;
}

function makeMockEquipmentItem(subType: string, overrides: Record<string, any> = {}) {
  const isArmor = subType === "armor";
  const isShield = subType === "shield";
  const item: Record<string, any> = {
    id: `eq-${subType}`,
    uuid: `Item.eq-${subType}`,
    name: isArmor ? "Breastplate" : isShield ? "Heavy Steel Shield" : "Cloak of Resistance",
    type: "equipment",
    isOwner: true,
    actor: null,
    system: {
      subType,
      equipmentSubtype: isArmor ? "mediumArmor" : isShield ? "heavyShield" : "",
      masterwork: false,
      cl: null,
      aura: { school: "" },
      price: { base: isArmor ? 200 : isShield ? 20 : 1000, unit: "gp" },
      weight: { value: isArmor ? 30 : isShield ? 15 : 1 },
      armor: {
        value: isArmor ? 6 : isShield ? 2 : 0,
        dex: isArmor ? 3 : null,
        acp: isArmor ? 4 : isShield ? 2 : 0,
        enh: null,
        material: { base: { value: "steel" }, normal: { value: "" }, addon: [] },
      },
      mods: {},
      rules: [],
      showIdentified: true,
      identified: true,
      isArmor: isArmor || isShield,
      hasSlots: subType === "wondrous",
      schema: { fields: { changes: {} } },
      ...(overrides.system ?? {}),
    },
    flags: structuredClone(overrides.flags ?? {}),
    updateCalls: [] as Record<string, unknown>[],
    async update(data: Record<string, unknown>) {
      item.updateCalls.push(structuredClone(data));
      applyDotUpdate(item, data);
      return item;
    },
  };
  return item;
}

describe("PF1e-Next Wave 2 — Magic Item Forge UI & Quick Create Dialog", () => {
  const savedGlobals: Record<string, unknown> = {};
  let WeaponSheetPF: any;
  let EquipmentSheetPF: any;
  let ItemCreateDialog: any;
  let FORGE_SHEET_ACTIONS: any;
  let getForgeUiState: any;
  let handleForgeNamelessChange: any;
  let prepareForgePartContext: any;
  let isForgeEligibleEquipment: any;
  let itemCreateSpy: ReturnType<typeof vi.fn>;
  let mockPacks: Map<string, any>;

  beforeAll(async () => {
    const g = globalThis as Record<string, unknown>;
    for (const k of ["foundry", "pf1", "CONFIG", "game", "ui", "Item", "_loc"]) {
      savedGlobals[k] = g[k];
    }

    mockPacks = new Map();
    itemCreateSpy = vi.fn();

    g._loc = (key: string) => key;
    g.ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() } };
    g.foundry = {
      applications: {
        api: {
          Application: StubApplicationV2,
          HandlebarsApplicationMixin: (Base: typeof StubApplicationV2) => Base,
        },
        sheets: {
          ItemSheetV2: StubItemSheetV2,
        },
        ux: {
          FormDataExtended: class {
            object: Record<string, unknown>;
            constructor(obj: Record<string, unknown> = {}) {
              this.object = obj;
            }
          },
        },
      },
      utils: {
        deepClone: <T>(v: T): T => structuredClone(v),
        mergeObject: (a: Record<string, any>, b: Record<string, any>) => deepMerge(a, b),
        expandObject: expandDotObject,
        isEmpty: (obj: unknown) => !obj || (typeof obj === "object" && Object.keys(obj).length === 0),
        logCompatibilityWarning: vi.fn(),
      },
    };
    g.CONFIG = {
      Item: {
        defaultType: "weapon",
        typeLabels: {
          weapon: "Weapon",
          equipment: "Equipment",
          feat: "Feat",
          buff: "Buff",
          consumable: "Consumable",
          spell: "Spell",
          loot: "Loot",
          container: "Container",
          ammo: "Ammo",
          attack: "Attack",
          class: "Class",
          race: "Race",
          implant: "Implant",
          spellcasting: "Spellcasting",
          base: "Base",
        },
        typeHints: {},
      },
    };
    g.Item = {
      implementation: {
        create: itemCreateSpy,
        defaultName: ({ type, subType }: { type?: string; subType?: string } = {}) =>
          subType ? `New ${type} (${subType})` : `New ${type ?? "Item"}`,
      },
    };
    g.game = {
      user: { isGM: true },
      packs: mockPacks,
      items: { _formatFolderSelectOptions: () => [{ id: "fld-1", name: "Treasure" }] },
    };
    g.pf1 = {
      config: {
        classTypes: { base: "Base", prestige: "Prestige" },
        attackTypes: { weapon: "Weapon", natural: "Natural" },
        featTypes: { feat: "Feat", classFeat: "Class Feature", trait: "Trait" },
        weaponTypes: {
          simple: { _label: "Simple" },
          martial: { _label: "Martial" },
          exotic: { _label: "Exotic" },
        },
        equipmentTypes: {
          armor: { _label: "Armor", lightArmor: "Light", mediumArmor: "Medium", heavyArmor: "Heavy" },
          shield: { _label: "Shield", buckler: "Buckler", heavyShield: "Heavy Shield" },
          wondrous: { _label: "Wondrous Item" },
          clothing: { _label: "Clothing" },
          other: { _label: "Other" },
        },
        equipmentSlots: {
          wondrous: { slotless: "Slotless", belt: "Belt", neck: "Neck" },
        },
        consumableTypes: { potion: "Potion", scroll: "Scroll", wand: "Wand", staff: "Staff", misc: "Misc" },
        lootTypes: { misc: "Misc", gear: "Gear" },
        buffTypes: { temp: "Temporary", spell: "Spell", item: "Item", misc: "Misc", perm: "Permanent" },
        implantTypes: { cybertech: "Cybertech" },
        ammoTypes: { arrow: "Arrow", bolt: "Bolt" },
      },
      utils: {
        i18n: { sortCollator: new Intl.Collator("en") },
      },
    };

    // Polyfill Array.prototype.findSplice if needed by upstream ItemSheetPF._getTabsConfig
    if (!("findSplice" in Array.prototype)) {
      Object.defineProperty(Array.prototype, "findSplice", {
        value(pred: (v: unknown) => boolean) {
          const idx = this.findIndex(pred);
          if (idx >= 0) return this.splice(idx, 1)[0];
          return undefined;
        },
        configurable: true,
      });
    }

    // @ts-expect-error -- Foundry .mjs runtime module
    const weaponMod = await import("../../module/applications/item/weapon-sheet.mjs");
    // @ts-expect-error -- Foundry .mjs runtime module
    const equipMod = await import("../../module/applications/item/equipment-sheet.mjs");
    // @ts-expect-error -- Foundry .mjs runtime module
    const createMod = await import("../../module/applications/item/item-create.mjs");

    WeaponSheetPF = weaponMod.WeaponSheetPF;
    FORGE_SHEET_ACTIONS = weaponMod.FORGE_SHEET_ACTIONS;
    getForgeUiState = weaponMod.getForgeUiState;
    handleForgeNamelessChange = weaponMod.handleForgeNamelessChange;
    prepareForgePartContext = weaponMod.prepareForgePartContext;
    EquipmentSheetPF = equipMod.EquipmentSheetPF;
    isForgeEligibleEquipment = equipMod.isForgeEligibleEquipment;
    ItemCreateDialog = createMod.ItemCreateDialog;
  });

  afterAll(() => {
    const g = globalThis as Record<string, unknown>;
    for (const [k, v] of Object.entries(savedGlobals)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  });

  /* ---------------------------------------------------------------------- */
  /*  1. Weapon / Armor / Shield Forge Mounting & Unidentified Gating        */
  /* ---------------------------------------------------------------------- */
  describe("1. Forge Tab & Part Mounting across WeaponSheetPF and EquipmentSheetPF", () => {
    it("mounts the forge part and Enchantment & Material tab on WeaponSheetPF (and hides it on unidentified weapons)", () => {
      expect(WeaponSheetPF.PARTS.forge?.template).toBe("systems/pf1-next/templates/items/parts/item-forge.hbs");

      const item = makeMockWeaponItem();
      const sheet = new WeaponSheetPF({ document: item });

      const tabs = sheet._getTabsConfig("primary").tabs;
      const forgeTab = tabs.find((t: any) => t.id === "forge");
      expect(forgeTab).toEqual({ id: "forge", label: "Enchantment & Material", identified: true });

      // Non-GM viewing unidentified weapon must NOT see the forge tab
      (globalThis as any).game.user.isGM = false;
      item.system.showIdentified = false;
      const hiddenTabs = sheet._getTabsConfig("primary").tabs;
      expect(hiddenTabs.some((t: any) => t.id === "forge")).toBe(false);
      (globalThis as any).game.user.isGM = true;
    });

    it("dynamically mounts Forge on EquipmentSheetPF ONLY for armor and shield, hiding it for wondrous/clothing/other", () => {
      expect(EquipmentSheetPF.PARTS.forge?.template).toBe("systems/pf1-next/templates/items/parts/item-forge.hbs");

      for (const subType of ["armor", "shield"]) {
        const item = makeMockEquipmentItem(subType);
        expect(isForgeEligibleEquipment(item)).toBe(true);
        const sheet = new EquipmentSheetPF({ document: item });
        expect(sheet._getTabsConfig("primary").tabs.some((t: any) => t.id === "forge")).toBe(true);
        expect(sheet._configureRenderParts({}).forge).toBeDefined();
      }

      for (const subType of ["wondrous", "clothing", "other"]) {
        const item = makeMockEquipmentItem(subType);
        expect(isForgeEligibleEquipment(item)).toBe(false);
        const sheet = new EquipmentSheetPF({ document: item });
        expect(sheet._getTabsConfig("primary").tabs.some((t: any) => t.id === "forge")).toBe(false);
        expect(sheet._configureRenderParts({}).forge).toBeUndefined();
      }

      // Unidentified armor hides forge part too
      const unidArmor = makeMockEquipmentItem("armor", { system: { showIdentified: false } });
      const unidSheet = new EquipmentSheetPF({ document: unidArmor });
      expect(unidSheet._configureRenderParts({}).forge).toBeUndefined();
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  2. Forge Context, Single-Source Mutations, Lock Guard & Silence        */
  /* ---------------------------------------------------------------------- */
  describe("2. Forge Context Preparation, Mutations, Material Grouping & Lock Enforcement", () => {
    it("prepares grouped materials (excluding magic/epic, preserving custom registry), DR bypass hints, 4 metric tiles, and silence-when-valid", async () => {
      const item = makeMockWeaponItem({
        system: {
          enh: 4,
          masterwork: true,
          material: { base: { value: "steel" }, normal: { value: "coldIron" }, addon: [] },
        },
      });
      const sheet = new WeaponSheetPF({ document: item });
      const ctx = await sheet._preparePartContext("forge", {});

      // Material groups exclude magic/epic
      const allMatIds = ctx.forge.materialGroups.flatMap((g: any) => g.options.map((o: any) => o.id));
      expect(allMatIds).not.toContain("magic");
      expect(allMatIds).not.toContain("epic");
      expect(ctx.forge.materialGroups.map((g: any) => g.label)).toEqual([
        "Standard",
        "Common Special",
        "Exotic & Primitive",
      ]);

      // Non-standard material shows 1-line impact summary
      expect(ctx.forge.materialImpactSummary).toContain("Bypasses DR/coldIron");
      // CRB p. 468 +4 DR bypass hint includes adamantine (DR only)
      expect(ctx.forge.drBypassHint).toContain("adamantine (DR only)");

      // 4 metrics: Effective Bonus +4/+10, Market Price, Craft Cost, CL 12 + Strong Evocation
      expect(ctx.forge.totalEffectiveBonus).toBe(4);
      expect(ctx.forge.marketPriceDisplay).toBe("34,330 gp");
      expect(ctx.forge.craftCostDisplay).toBe("17,330 gp");
      expect(ctx.forge.clValue).toBe("CL 12");
      expect(ctx.forge.auraSubLabel).toBe("Strong Evocation");

      // Silence-when-valid: zero errors
      expect(ctx.forge.hasErrors).toBe(false);

      // Custom unrecognized registry material is preserved in optgroup without wiping
      const customItem = makeMockWeaponItem({
        system: { material: { normal: { value: "skymetalHoracalcum" }, addon: [] } },
      });
      const customSheet = new WeaponSheetPF({ document: customItem });
      const customCtx = await customSheet._preparePartContext("forge", {});
      const customIds = customCtx.forge.materialGroups.flatMap((g: any) => g.options.map((o: any) => o.id));
      expect(customIds).toContain("skymetalHoracalcum");
      expect(customCtx.forge.selectedMaterialId).toBe("skymetalHoracalcum");
    });

    it("commits quality, material, price override, and ability mutations via buildForgeItemUpdate with zero double-pricing", async () => {
      const preservedUserRule: PF1RuleElementSource = {
        key: "FlatModifier",
        id: "user:custom-bonus",
        label: "Ancestral Blessing",
        selector: "init",
        value: 2,
        bonusType: "luck",
      };
      const item = makeMockEquipmentItem("armor", {
        system: { rules: [preservedUserRule] },
      });
      const sheet = new EquipmentSheetPF({ document: item });

      // 1. Set material to Mithral via nameless change
      await handleForgeNamelessChange(sheet, new Event("change"), {
        dataset: { forgeInput: "material" },
        value: "mithral",
      });
      expect(item.system.armor.material.normal.value).toBe("mithral");
      expect(item.system.masterwork).toBe(true);
      expect(item.system.price.base).toBe(200); // Mundane base price untouched (zero double-pricing!)

      // 2. Step enhancement to +3
      await FORGE_SHEET_ACTIONS.forgeSetQuality.call(sheet, new Event("click"), {
        dataset: { quality: "3" },
      });
      expect(item.system.armor.enh).toBe(3);

      // 3. Add Light Fortification (+1) and Glamered (+2,700 gp)
      await FORGE_SHEET_ACTIONS.forgeAddAbility.call(sheet, new Event("click"), {
        dataset: { abilityId: "fortificationLight" },
      });
      await FORGE_SHEET_ACTIONS.forgeAddAbility.call(sheet, new Event("click"), {
        dataset: { abilityId: "glamered" },
      });

      expect(item.flags["pf1-next"].forge.abilityIds).toEqual(["fortificationLight", "glamered"]);
      expect(item.flags["pf1-next"].forge.computed.marketPriceGp).toBe(22900);
      expect(item.flags["pf1-next"].forge.computed.craftCostGp).toBe(13550);
      expect(item.system.cl).toBe(13);
      expect(item.system.aura.school).toBe("abj");
      expect(item.system.price.base).toBe(200);
      expect(item.system.mods.forge_fortificationLight.price.enh).toBe(1);
      expect(item.system.mods.forge_glamered.price.value).toBe(2700);
      // Preserves non-Forge user rules alongside emitted forge:* rules
      expect(item.system.rules.some((r: any) => r.id === "user:custom-bonus")).toBe(true);
      expect(item.system.rules.some((r: any) => String(r.id).startsWith("forge:"))).toBe(true);

      // 4. Toggle manual Market Price override lock and set custom 25,000 gp
      await FORGE_SHEET_ACTIONS.forgeTogglePriceOverride.call(sheet);
      expect(item.flags["pf1-next"].forge.priceOverride.locked).toBe(true);
      await handleForgeNamelessChange(sheet, new Event("change"), {
        dataset: { forgeInput: "manualPrice" },
        value: "25000",
      });
      expect(item.flags["pf1-next"].forge.priceOverride.marketPriceGp).toBe(25000);
      const overrideCtx = prepareForgePartContext(sheet, {});
      expect(overrideCtx.marketPriceDisplay).toBe("25,000 gp");
      expect(item.system.price.base).toBe(200);
    });

    it("locks all Forge mutations when isSafeEditable is false", async () => {
      const item = makeMockWeaponItem({ system: { enh: 1, masterwork: true } });
      const sheet = new WeaponSheetPF({ document: item, editable: false });
      const ctx = prepareForgePartContext(sheet, {});
      expect(ctx.editable).toBe(false);
      expect(ctx.qualitySteps.every((s: any) => s.disabled)).toBe(true);

      await FORGE_SHEET_ACTIONS.forgeSetQuality.call(sheet, new Event("click"), { dataset: { quality: "5" } });
      await FORGE_SHEET_ACTIONS.forgeAddAbility.call(sheet, new Event("click"), { dataset: { abilityId: "flaming" } });
      await handleForgeNamelessChange(sheet, new Event("change"), {
        dataset: { forgeInput: "material" },
        value: "adamantine",
      });

      expect(item.updateCalls).toHaveLength(0);
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  3. Hybrid Picker Filtering, Incompatibility Toggle, Choices & Swaps    */
  /* ---------------------------------------------------------------------- */
  describe("3. Hybrid Special Abilities Picker — Filtering, Incompatibility, Choices & tierGroup Swaps", () => {
    it("filters by cost tier and search, auto-hides incompatible abilities, and reveals them on toggle", async () => {
      const warhammer = makeMockWeaponItem({
        name: "Warhammer",
        system: {
          enh: 1,
          masterwork: true,
          weaponSubtype: "1h",
          damageTypes: ["bludgeoning"],
          properties: new Set(),
        },
      });
      const sheet = new WeaponSheetPF({ document: warhammer });

      // Default resting picker: empty search -> role groups; incompatible (Vorpal, Keen, Seeking, Adaptive) auto-hidden
      let forge = prepareForgePartContext(sheet, {});
      expect(forge.picker.groups.length).toBeGreaterThanOrEqual(4);
      expect(forge.picker.hiddenIncompatibleCount).toBeGreaterThan(0);
      expect(forge.picker.items.some((r: any) => r.id === "vorpal")).toBe(false);
      expect(forge.picker.items.some((r: any) => r.id === "seeking")).toBe(false);

      // Toggle "Show incompatible" -> Vorpal and Seeking appear marked disabled/incompatible
      await handleForgeNamelessChange(sheet, new Event("change"), {
        dataset: { forgeInput: "showIncompatible" },
        checked: true,
      });
      forge = prepareForgePartContext(sheet, {});
      const vorpalRow = forge.picker.items.find((r: any) => r.id === "vorpal");
      expect(vorpalRow).toBeDefined();
      expect(vorpalRow.compatible).toBe(false);
      expect(vorpalRow.selectable).toBe(false);

      // Filter by Flat gp tier on Armor
      const armor = makeMockEquipmentItem("armor", {
        system: { equipmentSubtype: "heavyArmor", armor: { value: 9, dex: 1, acp: 6, enh: 1 } },
      });
      const armorSheet = new EquipmentSheetPF({ document: armor });
      await FORGE_SHEET_ACTIONS.forgeSetCostTier.call(armorSheet, new Event("click"), {
        dataset: { costTier: "flat" },
      });
      const armorForge = prepareForgePartContext(armorSheet, {});
      expect(armorForge.picker.items.length).toBeGreaterThan(0);
      expect(armorForge.picker.items.every((r: any) => r.equivalentBonus === 0 && r.flatPriceGp > 0)).toBe(true);
      // Light-armor-only Brawling & Shield-only Bashing are auto-hidden on Heavy Armor
      expect(armorForge.picker.items.some((r: any) => r.id === "brawling")).toBe(false);
      expect(armorForge.picker.items.some((r: any) => r.id === "bashing")).toBe(false);

      // Search filters flat list
      await handleForgeNamelessChange(armorSheet, new Event("change"), {
        dataset: { forgeInput: "abilitySearch" },
        value: "glamer",
      });
      const searchForge = prepareForgePartContext(armorSheet, {});
      expect(searchForge.picker.hasSearch).toBe(true);
      expect(searchForge.picker.items.map((r: any) => r.id)).toEqual(["glamered"]);
    });

    it("supports one-click tierGroup upgrade swaps, inline choice updates, and multi-add popover retention", async () => {
      const sword = makeMockWeaponItem({ system: { enh: 1, masterwork: true } });
      const sheet = new WeaponSheetPF({ document: sword });

      // Add Flaming (+1) -> popover stays open for multi-add
      await FORGE_SHEET_ACTIONS.forgeAddAbility.call(sheet, new Event("click"), {
        dataset: { abilityId: "flaming" },
      });
      expect(getForgeUiState(sheet).popoverOpen).toBe(true);
      expect(sword.flags["pf1-next"].forge.abilityIds).toEqual(["flaming"]);

      // Picker annotates Flaming Burst as "Upgrades Flaming"
      let forge = prepareForgePartContext(sheet, {});
      const burstRow = forge.picker.items.find((r: any) => r.id === "flamingBurst");
      expect(burstRow.statusKind).toBe("upgrades");
      expect(burstRow.statusLabel).toBe("Upgrades Flaming");
      expect(burstRow.selectable).toBe(true);

      // Clicking Flaming Burst swaps out Flaming in one click!
      await FORGE_SHEET_ACTIONS.forgeAddAbility.call(sheet, new Event("click"), {
        dataset: { abilityId: "flamingBurst" },
      });
      expect(sword.flags["pf1-next"].forge.abilityIds).toEqual(["flamingBurst"]);
      expect(sword.system.mods.forge_flaming).toBeUndefined();
      expect(sword.system.mods.forge_flamingBurst).toBeDefined();

      // Add Bane (+1) and change inline designated foe choice to "dragon"
      await FORGE_SHEET_ACTIONS.forgeAddAbility.call(sheet, new Event("click"), {
        dataset: { abilityId: "bane" },
      });
      await handleForgeNamelessChange(sheet, new Event("change"), {
        dataset: { forgeInput: "abilityChoice", abilityId: "bane" },
        value: "dragon",
      });
      expect(sword.flags["pf1-next"].forge.choices.bane).toBe("dragon");
      const baneRule = sword.system.rules.find((r: any) => r.id === "forge:weapon:bane:dmg");
      expect(baneRule.label).toContain("Dragons");

      // Remove Bane cleanly
      await FORGE_SHEET_ACTIONS.forgeRemoveAbility.call(sheet, new Event("click"), {
        dataset: { abilityId: "bane" },
      });
      expect(sword.flags["pf1-next"].forge.abilityIds).toEqual(["flamingBurst"]);

      // Attempting to add an ability below +1 sets transient error banner without mutating item
      const mundane = makeMockWeaponItem({ system: { enh: null, masterwork: false } });
      const mundaneSheet = new WeaponSheetPF({ document: mundane });
      await FORGE_SHEET_ACTIONS.forgeAddAbility.call(mundaneSheet, new Event("click"), {
        dataset: { abilityId: "flaming" },
      });
      expect(mundane.updateCalls).toHaveLength(0);
      forge = prepareForgePartContext(mundaneSheet, {});
      expect(forge.hasErrors).toBe(true);
      expect(forge.errors[0]).toContain("+1 enhancement");
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  4. Quick Create Dialog — packType Fix, Filtering, Presets & Routing    */
  /* ---------------------------------------------------------------------- */
  describe("4. Quick Create Dialog (ItemCreateDialog)", () => {
    it("fixes the pre-existing packType sort bug to pick the most common item type in a pack", () => {
      mockPacks.set("pf1-next.test-pack", {
        index: {
          size: 5,
          *[Symbol.iterator]() {
            yield { type: "loot" };
            yield { type: "feat" };
            yield { type: "feat" };
            yield { type: "feat" };
            yield { type: "weapon" };
          },
        },
        _formatFolderSelectOptions: () => [],
      });

      const dlg = new ItemCreateDialog({ createOptions: { pack: "pf1-next.test-pack" } });
      expect(dlg.packType).toBe("feat");
      expect(dlg.quickState.categoryId).toBe("ability");
    });

    it("strictly filters plain-English categories by options.types and preserves caller creationData", () => {
      // Weapon-only actor `+` button
      const wpnDlg = new ItemCreateDialog({ types: ["weapon"] });
      const wpnCtx = wpnDlg._prepareFormContext({}, {});
      expect(wpnCtx.quickCreate.categories.map((c: any) => c.id)).toEqual(["weapon"]);
      expect(wpnCtx.quickCreate.showCategoryGrid).toBe(false);
      expect(wpnCtx.quickCreate.isWeaponChassis).toBe(true);
      expect(wpnCtx.quickCreate.footerHint).toBe("Opens to Enchantment & Material");

      // Equipment actor `+` button with initial wondrous subType -> shows armor & wondrous, selects wondrous
      const eqDlg = new ItemCreateDialog({
        types: ["equipment"],
        creationData: { type: "equipment", system: { subType: "wondrous", slot: "belt" } },
      });
      const eqCtx = eqDlg._prepareFormContext({}, {});
      expect(eqCtx.quickCreate.categories.map((c: any) => c.id)).toEqual(["armor", "wondrous"]);
      expect(eqDlg.quickState.categoryId).toBe("wondrous");
      expect(eqDlg.quickState.wondrousSlot).toBe("belt");
      expect(eqCtx.quickCreate.footerHint).toBe("Opens to Effects");

      // Feat actor `+` button with trait subType preserves `trait`
      const traitDlg = new ItemCreateDialog({
        types: ["feat"],
        creationData: { type: "feat", system: { subType: "trait" } },
      });
      const traitBuilt = traitDlg.buildFinalCreatePayload({ name: "Reactionary", abilityType: "ex" });
      expect(traitBuilt.createData.type).toBe("feat");
      expect(traitBuilt.createData.system.subType).toBe("trait");
      expect(traitBuilt.createData.system.abilityType).toBe("ex");

      // Class-only `+` button resolves foundry type "class" (never clobbered to "loot")
      const classDlg = new ItemCreateDialog({ types: ["class"] });
      const classBuilt = classDlg.buildFinalCreatePayload({ name: "Paladin" });
      expect(classBuilt.createData.type).toBe("class");

      // Fallback for specialized types outside guided categories (e.g. spellcasting)
      const scDlg = new ItemCreateDialog({ types: ["spellcasting"] });
      const scCtx = scDlg._prepareFormContext({}, {});
      expect(scCtx.quickCreate.guided).toBe(false);
      expect(scCtx.type).toBe("spellcasting");
    });

    it("seeds validated system.rules from starter presets and normalizes chassis setup fields", () => {
      // Wondrous Item + Ability Score Booster (CHA) + Headband slot
      const dlg = new ItemCreateDialog();
      dlg.quickState.categoryId = "wondrous";
      dlg.quickState.presetId = "ability-booster";
      dlg.quickState.presetAbility = "cha";
      dlg.quickState.wondrousSlot = "headband";

      const { createData, destinationTab } = dlg.buildFinalCreatePayload({
        name: "Headband of Alluring Charisma +2",
      });
      expect(createData.type).toBe("equipment");
      expect(createData.system.subType).toBe("wondrous");
      expect(createData.system.slot).toBe("headband");
      expect(destinationTab).toBe("effects");
      expect(createData.system.rules).toHaveLength(1);
      expect(createData.system.rules[0].selector).toBe("cha");
      expect(validateRuleElement(createData.system.rules[0]).valid).toBe(true);

      // Armor chassis (Breastplate) normalizes price `{ base: 200, unit: "gp" }` and `equipmentSubtype: "mediumArmor"`
      const armorDlg = new ItemCreateDialog();
      armorDlg.quickState.categoryId = "armor";
      armorDlg.quickState.armorChassisId = "breastplate";
      const armorBuilt = armorDlg.buildFinalCreatePayload({ name: "Mithral Breastplate" });
      expect(armorBuilt.createData.type).toBe("equipment");
      expect(armorBuilt.createData.system.subType).toBe("armor");
      expect(armorBuilt.createData.system.equipmentSubtype).toBe("mediumArmor");
      expect(armorBuilt.createData.system.price).toEqual({ base: 200, unit: "gp" });
      expect(armorBuilt.createData.system.armor.value).toBe(6);
      expect(armorBuilt.destinationTab).toBe("forge");
    });

    it("routes post-create sheet opening to forge for weapons/armor and effects for wondrous/abilities, and resolves null on Cancel", async () => {
      // 1. Weapon creation -> opens sheet and calls changeTab("forge", "primary")
      const weaponSheetMock = {
        options: {} as Record<string, any>,
        render: vi.fn(async () => {}),
        changeTab: vi.fn(),
        _getTabsConfig: () => ({ tabs: [{ id: "description" }, { id: "details" }, { id: "forge" }] }),
      };
      itemCreateSpy.mockResolvedValueOnce({ id: "new-wpn", sheet: weaponSheetMock });

      const wpnDlg = new ItemCreateDialog({ types: ["weapon"] });
      await ItemCreateDialog._onSubmit.call(wpnDlg, new Event("submit"), {}, {
        object: { name: "Dawnblade", weaponChassisId: "longsword" },
      });
      const createdWeapon = await wpnDlg.promise;
      expect(createdWeapon.id).toBe("new-wpn");
      expect(weaponSheetMock.options.initialTab).toBe("forge");
      expect(weaponSheetMock.render).toHaveBeenCalledWith({ force: true, tab: "forge" });
      expect(weaponSheetMock.changeTab).toHaveBeenCalledWith("forge", "primary", { force: true });

      // 2. Ability creation -> opens sheet and calls changeTab("effects", "primary")
      const abilitySheetMock = {
        options: {} as Record<string, any>,
        render: vi.fn(async () => {}),
        changeTab: vi.fn(),
        _getTabsConfig: () => ({ tabs: [{ id: "description" }, { id: "effects" }] }),
      };
      itemCreateSpy.mockResolvedValueOnce({ id: "new-feat", sheet: abilitySheetMock });

      const featDlg = new ItemCreateDialog({ types: ["feat"] });
      await ItemCreateDialog._onSelectPreset.call(featDlg, new Event("click"), {
        dataset: { presetId: "toggleable-stance" },
      });
      await ItemCreateDialog._onSubmit.call(featDlg, new Event("submit"), {}, {
        object: { name: "Dawn Guard", abilityType: "su" },
      });
      const createdFeat = await featDlg.promise;
      expect(createdFeat.id).toBe("new-feat");
      expect(abilitySheetMock.options.initialTab).toBe("effects");
      expect(abilitySheetMock.changeTab).toHaveBeenCalledWith("effects", "primary", { force: true });

      // 3. Explicit Cancel resolves null without creating
      const cancelDlg = new ItemCreateDialog();
      await ItemCreateDialog._onCancelCreate.call(cancelDlg);
      expect(await cancelDlg.promise).toBeNull();
    });
  });

  /* ---------------------------------------------------------------------- */
  /*  5. Template Hygiene & Accessibility Contract Verification              */
  /* ---------------------------------------------------------------------- */
  describe("5. Template Hygiene & ARIA Accessibility Contract", () => {
    const repoRoot = path.resolve(import.meta.dirname, "../..");
    const forgeHbs = fs.readFileSync(path.join(repoRoot, "public/templates/items/parts/item-forge.hbs"), "utf8");
    const createHbs = fs.readFileSync(path.join(repoRoot, "public/templates/widgets/item-create.hbs"), "utf8");

    it("enforces zero inline style=, zero raw title=, zero unsafe triple-stash, and zero dev text leaks", () => {
      for (const [label, src] of [["item-forge.hbs", forgeHbs], ["item-create.hbs", createHbs]] as const) {
        expect(src, `${label} inline style`).not.toMatch(/(?<![a-zA-Z0-9-])style\s*=/i);
        expect(src, `${label} raw title`).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
        expect(src, `${label} triple-stash`).not.toMatch(/\{\{\{[\s\S]*?\}\}\}/);
        expect(src, `${label} dev leak`).not.toContain("original_book_verified");
      }
    });

    it("wires every static data-action in both templates to a real handler and uses required ARIA semantics", () => {
      const forgeActions = [...forgeHbs.matchAll(/\bdata-action="([^"]+)"/g)].map((m) => m[1]!);
      expect(forgeActions.length).toBeGreaterThan(0);
      for (const action of forgeActions) {
        expect(WeaponSheetPF.DEFAULT_OPTIONS.actions[action], `WeaponSheetPF action ${action}`).toBeTypeOf("function");
        expect(EquipmentSheetPF.DEFAULT_OPTIONS.actions[action], `EquipmentSheetPF action ${action}`).toBeTypeOf("function");
      }

      // Nameless Forge controls (no `name=` attributes inside item-forge.hbs so submitOnChange never collides)
      expect(forgeHbs).not.toMatch(/\bname\s*=/i);

      // Required ARIA semantics
      expect(forgeHbs).toContain('role="combobox"');
      expect(forgeHbs).toContain('role="listbox"');
      expect(forgeHbs).toContain('role="option"');
      expect(forgeHbs).toContain('role="progressbar"');
      expect(forgeHbs).toContain("aria-pressed=");

      const createActions = [...createHbs.matchAll(/\bdata-action="([^"]+)"/g)].map((m) => m[1]!);
      expect(createActions.length).toBeGreaterThan(0);
      for (const action of createActions) {
        expect(ItemCreateDialog.DEFAULT_OPTIONS.actions[action], `ItemCreateDialog action ${action}`).toBeTypeOf("function");
      }
      expect(createHbs).toContain("aria-pressed=");
    });
  });
});
