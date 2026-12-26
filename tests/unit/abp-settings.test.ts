import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error .mjs runtime module without bundled .d.ts
import { MIGRATION_SCHEMA_VERSION, SYSTEM_ID } from "../../module/const.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

const EXPECTED_TWEAK_CONTRACT: Readonly<Record<string, readonly string[]>> = {
  specialAbilityTaxMode: ["raw_subtract", "separate_budget", "no_weapon_armor_abp"],
  naturalAttackAttunement: ["raw_none", "mark_seifter_split", "all_wielded_and_natural"],
  weaponAttunementScope: ["raw_single_or_split", "twf_full_parity", "weapon_type_group", "all_wielded_unified"],
  armorShieldAttunementScope: ["raw_single_or_split", "shield_full_parity"],
  reattunementTime: ["raw_24h", "rest_8h", "short_10min", "instant_equipped"],
  unarmoredArmorAttunement: ["raw_clothing_only", "stacks_with_mage_armor"],
  intProwessSkillRanks: ["raw_no_extra_ranks", "headband_tied_skills", "free_permanent_ranks"],
  prowessAllocationMode: ["raw_split_pools", "unified_flexible_pool"],
  prowessTimingMode: ["raw_unchained", "smoothed_early"],
  prowessRetrainingPolicy: ["raw_locked", "downtime_retrain", "level_up_respec"],
  companionAbpMode: ["none", "edl_minus_4", "shared_master_attunement", "companion_items_allowed"],
  classFeatureCompensation: ["raw_no_change", "convert_to_special_abilities"],
  bigSixItemPolicy: ["stacking_only", "suppress_big_six_bonuses"],
};

const EXPECTED_COMMUNITY_RECOMMENDED: Readonly<Record<string, string>> = {
  specialAbilityTaxMode: "separate_budget",
  naturalAttackAttunement: "all_wielded_and_natural",
  weaponAttunementScope: "all_wielded_unified",
  armorShieldAttunementScope: "shield_full_parity",
  reattunementTime: "short_10min",
  unarmoredArmorAttunement: "stacks_with_mage_armor",
  intProwessSkillRanks: "free_permanent_ranks",
  prowessAllocationMode: "raw_split_pools",
  prowessTimingMode: "raw_unchained",
  prowessRetrainingPolicy: "level_up_respec",
  companionAbpMode: "edl_minus_4",
  classFeatureCompensation: "convert_to_special_abilities",
  bigSixItemPolicy: "stacking_only",
};

interface MockFieldInstance {
  options: Record<string, unknown>;
  initial?: unknown;
  choices?: Record<string, string>;
}

interface RegisteredSettingRecord {
  ns: string;
  key: string;
  options: Record<string, unknown>;
}

interface RegisteredMenuRecord {
  ns: string;
  key: string;
  options: Record<string, unknown>;
}

function getNestedLocalization(root: Record<string, unknown>, dottedKey: string): unknown {
  let cursor: unknown = root;
  for (const part of dottedKey.split(".")) {
    if (!cursor || typeof cursor !== "object" || !(part in cursor)) {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

function createFoundrySettingsHarness(options: { isGM?: boolean } = {}) {
  class MockField implements MockFieldInstance {
    options: Record<string, unknown>;
    initial?: unknown;
    choices?: Record<string, string>;

    constructor(opts: Record<string, unknown> = {}) {
      this.options = opts;
      this.initial = opts.initial;
      if (opts.choices && typeof opts.choices === "object") {
        this.choices = opts.choices as Record<string, string>;
      }
    }
  }

  class MockStringField extends MockField {}
  class MockBooleanField extends MockField {}
  class MockNumberField extends MockField {}
  class MockObjectField extends MockField {}
  class MockSetField extends MockField {
    element: unknown;
    constructor(element: unknown, opts: Record<string, unknown> = {}) {
      super(opts);
      this.element = element;
    }
  }
  class MockSchemaField extends MockField {
    fields: Record<string, MockField>;
    constructor(fieldsMap: Record<string, MockField>, opts: Record<string, unknown> = {}) {
      super(opts);
      this.fields = fieldsMap;
    }
  }

  class MockDataModel {
    static defineSchema(): Record<string, MockField> {
      return {};
    }

    static migrateData(source: Record<string, unknown>) {
      return source;
    }

    schema: { fields: Record<string, MockField> };

    constructor(source: Record<string, unknown> = {}) {
      const ctor = this.constructor as typeof MockDataModel;
      const fields = ctor.defineSchema();
      this.schema = { fields };
      const cloned = structuredClone(source);
      const migrated = ctor.migrateData(cloned) ?? cloned;
      for (const [key, field] of Object.entries(fields)) {
        const init = typeof field.initial === "function" ? (field.initial as () => unknown)() : field.initial;
        (this as Record<string, unknown>)[key] = migrated[key] !== undefined ? migrated[key] : init;
      }
    }

    updateSource(patch: Record<string, unknown>) {
      for (const [key, value] of Object.entries(patch)) {
        if (key in this.schema.fields) {
          (this as Record<string, unknown>)[key] = value;
        }
      }
    }

    toObject(): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(this.schema.fields)) {
        out[key] = structuredClone((this as Record<string, unknown>)[key]);
      }
      return out;
    }
  }

  class MockApplicationV2 {
    id = "mock-app";
    options: Record<string, unknown>;
    renderCalls: Array<unknown> = [];
    element: { querySelector: (sel: string) => unknown } | null = null;
    form: { elements: Array<{ disabled: boolean }> } | null = null;
    window: { content?: { contains: (el: unknown) => boolean; querySelectorAll: (sel: string) => Array<{ disabled: boolean }> } } | null = null;

    constructor(opts: Record<string, unknown> = {}) {
      const ctor = this.constructor as { DEFAULT_OPTIONS?: Record<string, unknown> };
      this.options = { ...(ctor.DEFAULT_OPTIONS ?? {}), ...opts };
      if (typeof this.options.id === "string") {
        this.id = this.options.id;
      }
    }

    async _prepareContext(_options?: unknown): Promise<Record<string, unknown>> {
      return {};
    }

    async _preparePartContext(_partId: string, context: Record<string, unknown>, _options?: unknown): Promise<Record<string, unknown>> {
      return context;
    }

    _onRender(_context: unknown, _options?: unknown) {}

    _onChangeForm(_formConfig: unknown, _event: unknown) {}

    _onClose(_options?: unknown) {}

    render(arg?: unknown) {
      this.renderCalls.push(arg);
      return this;
    }

    async close(_opts?: unknown) {}
  }

  const HandlebarsApplicationMixin = <T>(Base: T): T => Base;

  const registeredSettings = new Map<string, RegisteredSettingRecord>();
  const registeredMenus = new Map<string, RegisteredMenuRecord>();
  const settingValues = new Map<string, unknown>();
  const settingMetadata = new Map<string, Record<string, unknown>>();
  const notifications = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const refreshActors = vi.fn();
  const refreshSheets = vi.fn();

  const gameMock = {
    user: { isGM: options.isGM ?? true },
    settings: {
      settings: settingMetadata,
      storage: {
        get: () => [],
      },
      register: vi.fn((ns: string, key: string, opts: Record<string, unknown>) => {
        const full = `${ns}.${key}`;
        registeredSettings.set(key, { ns, key, options: opts });
        settingMetadata.set(full, opts);
        if (!settingValues.has(full)) {
          if ("default" in opts) {
            settingValues.set(full, opts.default);
          } else if (opts.type && typeof opts.type === "object" && "initial" in opts.type) {
            settingValues.set(full, (opts.type as MockField).initial);
          } else if (typeof opts.type === "function") {
            settingValues.set(full, new (opts.type as new () => unknown)());
          }
        }
      }),
      registerMenu: vi.fn((ns: string, key: string, opts: Record<string, unknown>) => {
        registeredMenus.set(key, { ns, key, options: opts });
      }),
      get: vi.fn((ns: string, key: string) => settingValues.get(`${ns}.${key}`)),
      set: vi.fn(async (ns: string, key: string, value: unknown) => {
        const full = `${ns}.${key}`;
        const reg = registeredSettings.get(key);
        let stored = value;
        if (reg && typeof reg.options.type === "function" && !(value instanceof (reg.options.type as new () => unknown))) {
          stored = new (reg.options.type as new (src?: unknown) => unknown)(value);
        }
        settingValues.set(full, stored);
        if (reg && typeof reg.options.onChange === "function") {
          (reg.options.onChange as (v: unknown) => void)(stored);
        }
        return stored;
      }),
    },
  };

  const pf1Mock: Record<string, unknown> = {
    const: { SYSTEM_ID, MIGRATION_SCHEMA_VERSION },
    models: {
      fields: {
        FormulaField: MockStringField,
      },
    },
    config: {
      skillPresets: {
        core: { label: "Core", packs: ["pf1-next.skills-core"] },
      },
    },
    applications: {
      settings: {
        ExperienceConfigModel: {
          schema: {
            fields: {
              track: {
                choices: {
                  fast: "Fast",
                  medium: "Medium",
                  slow: "Slow",
                  custom: "Custom",
                },
              },
            },
          },
        },
      },
    },
    utils: {
      getDistanceSystem: () => "imperial",
      getWeightSystem: () => "imperial",
      refreshActors,
      refreshSheets,
      deepClone: <T>(v: T): T => structuredClone(v),
    },
  };

  vi.stubGlobal("foundry", {
    abstract: {
      DataModel: MockDataModel,
    },
    applications: {
      api: {
        ApplicationV2: MockApplicationV2,
        HandlebarsApplicationMixin,
      },
      instances: new Map(),
      settings: {
        SettingsConfig: {
          reloadConfirm: vi.fn(),
        },
      },
      sheets: {
        TokenConfig: class {},
      },
    },
    data: {
      fields: {
        StringField: MockStringField,
        BooleanField: MockBooleanField,
        NumberField: MockNumberField,
        ObjectField: MockObjectField,
        SetField: MockSetField,
        SchemaField: MockSchemaField,
      },
    },
    utils: {
      deepClone: <T>(v: T): T => structuredClone(v),
      expandObject: (obj: Record<string, unknown>) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj)) {
          const parts = k.split(".");
          let cur = out;
          for (let i = 0; i < parts.length - 1; i += 1) {
            const part = parts[i]!;
            if (!cur[part] || typeof cur[part] !== "object") cur[part] = {};
            cur = cur[part] as Record<string, unknown>;
          }
          cur[parts[parts.length - 1]!] = v;
        }
        return out;
      },
      mergeObject: (target: Record<string, unknown>, source: Record<string, unknown>) => Object.assign(target, source),
      diffObject: () => ({}),
      isEmpty: (v: unknown) => v == null || (typeof v === "object" && Object.keys(v).length === 0),
    },
  });

  vi.stubGlobal("game", gameMock);
  vi.stubGlobal("pf1", pf1Mock);
  vi.stubGlobal("ui", { notifications, chat: { render: vi.fn() } });
  vi.stubGlobal("canvas", { perception: { update: vi.fn() } });
  vi.stubGlobal("_loc", (s: string) => s);

  return {
    gameMock,
    pf1Mock,
    registeredSettings,
    registeredMenus,
    settingValues,
    notifications,
    refreshActors,
  };
}

describe("GitHub Issue #14 — ABP World Settings, Presets, Dialog & Progressive Disclosure", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps MIGRATION_SCHEMA_VERSION frozen at 12.0.0 and registers abpMode, abpScope, abpConfig, and abpConfigMenu", async () => {
    expect(MIGRATION_SCHEMA_VERSION).toBe("12.0.0");

    const env = createFoundrySettingsHarness();
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { registerSystemSettings } = await import("../../module/settings.mjs");
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { AbpConfig, AbpConfigModel, ABP_RAW_TWEAKS } = await import("../../module/applications/settings/abp-config.mjs");

    registerSystemSettings();

    // abpMode
    const abpModeReg = env.registeredSettings.get("abpMode");
    expect(abpModeReg).toBeDefined();
    expect(abpModeReg!.ns).toBe(SYSTEM_ID);
    expect(abpModeReg!.options.scope).toBe("world");
    expect(abpModeReg!.options.config).toBe(false);
    const abpModeField = abpModeReg!.options.type as MockFieldInstance;
    expect(abpModeField.initial).toBe("disabled");
    expect(Object.keys(abpModeField.choices ?? {})).toEqual(["disabled", "standard", "no_magic_items"]);

    // abpScope
    const abpScopeReg = env.registeredSettings.get("abpScope");
    expect(abpScopeReg).toBeDefined();
    expect(abpScopeReg!.ns).toBe(SYSTEM_ID);
    expect(abpScopeReg!.options.scope).toBe("world");
    expect(abpScopeReg!.options.config).toBe(false);
    const abpScopeField = abpScopeReg!.options.type as MockFieldInstance;
    expect(abpScopeField.initial).toBe("pc");
    expect(Object.keys(abpScopeField.choices ?? {})).toEqual(["pc", "pc_and_companions", "all"]);

    // abpConfig
    const abpConfigReg = env.registeredSettings.get("abpConfig");
    expect(abpConfigReg).toBeDefined();
    expect(abpConfigReg!.ns).toBe(SYSTEM_ID);
    expect(abpConfigReg!.options.scope).toBe("world");
    expect(abpConfigReg!.options.config).toBe(false);
    expect(abpConfigReg!.options.type).toBe(AbpConfigModel);
    expect(abpConfigReg!.options.default).toBeInstanceOf(AbpConfigModel);
    expect((abpConfigReg!.options.default as { toObject: () => Record<string, unknown> }).toObject()).toEqual({
      preset: "raw_unchained",
      ...ABP_RAW_TWEAKS,
    });

    // abpConfigMenu
    const abpMenuReg = env.registeredMenus.get("abpConfigMenu");
    expect(abpMenuReg).toBeDefined();
    expect(abpMenuReg!.ns).toBe(SYSTEM_ID);
    expect(abpMenuReg!.options.type).toBe(AbpConfig);
    expect(abpMenuReg!.options.restricted).toBe(true);

    // Cached on pf1.settings and refreshed on change
    const settingsCache = env.pf1Mock.settings as Record<string, unknown>;
    expect(settingsCache.abpMode).toBe("disabled");
    expect(settingsCache.abpScope).toBe("pc");
    expect(settingsCache.abpConfig).toBeInstanceOf(AbpConfigModel);

    await env.gameMock.settings.set(SYSTEM_ID, "abpMode", "standard");
    expect(settingsCache.abpMode).toBe("standard");
    expect(env.refreshActors).toHaveBeenCalledTimes(1);
  });

  it("enforces the exact 13 AbpTweaksConfig keys, allowed enums, and preset defaults matching abp-core", async () => {
    createFoundrySettingsHarness();
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const abpMod = await import("../../module/applications/settings/abp-config.mjs");

    expect(abpMod.ABP_MODES).toEqual(["disabled", "standard", "no_magic_items"]);
    expect(abpMod.ABP_SCOPES).toEqual(["pc", "pc_and_companions", "all"]);
    expect(abpMod.ABP_PRESET_IDS).toEqual(["raw_unchained", "community_recommended", "big_four_only", "custom"]);

    const expectedKeys = Object.keys(EXPECTED_TWEAK_CONTRACT);
    expect(abpMod.ABP_TWEAK_KEYS).toEqual(expectedKeys);
    expect(abpMod.ABP_TWEAK_KEYS).toHaveLength(13);

    const schema = abpMod.AbpConfigModel.defineSchema();
    expect(Object.keys(schema)).toEqual(["preset", ...expectedKeys]);
    expect(Object.keys(schema.preset.choices)).toEqual([
      "raw_unchained",
      "community_recommended",
      "big_four_only",
      "custom",
    ]);

    for (const [key, allowedValues] of Object.entries(EXPECTED_TWEAK_CONTRACT)) {
      expect(Object.keys(abpMod.ABP_TWEAK_CHOICES[key])).toEqual(allowedValues);
      expect(Object.keys(schema[key].choices)).toEqual(allowedValues);
      expect(schema[key].initial).toBe(allowedValues[0]);
      expect(abpMod.ABP_RAW_TWEAKS[key]).toBe(allowedValues[0]);
    }

    // Preset: community_recommended
    expect(abpMod.ABP_PRESET_TWEAKS.community_recommended).toEqual(EXPECTED_COMMUNITY_RECOMMENDED);

    // Preset: big_four_only (no_weapon_armor_abp + RAW for the rest)
    expect(abpMod.ABP_PRESET_TWEAKS.big_four_only).toEqual({
      ...abpMod.ABP_RAW_TWEAKS,
      specialAbilityTaxMode: "no_weapon_armor_abp",
    });

    // DataModel preset hydration & legacy nested tweaks migration
    const communityModel = new abpMod.AbpConfigModel({ preset: "community_recommended" });
    expect(communityModel.toObject()).toEqual({
      preset: "community_recommended",
      ...EXPECTED_COMMUNITY_RECOMMENDED,
    });
    expect(communityModel.tweaks).toEqual(EXPECTED_COMMUNITY_RECOMMENDED);

    const migratedLegacy = new abpMod.AbpConfigModel({
      preset: "custom",
      tweaks: {
        reattunementTime: "instant_equipped",
        bigSixItemPolicy: "suppress_big_six_bonuses",
      },
    });
    expect(migratedLegacy.preset).toBe("custom");
    expect(migratedLegacy.reattunementTime).toBe("instant_equipped");
    expect(migratedLegacy.bigSixItemPolicy).toBe("suppress_big_six_bonuses");
    expect(migratedLegacy.specialAbilityTaxMode).toBe("raw_subtract");

    // Normalization sanitizes invalid inputs cleanly
    expect(abpMod.normalizeAbpConfigData({
      preset: "invalid_preset",
      specialAbilityTaxMode: "bogus",
      reattunementTime: "short_10min",
    })).toEqual({
      preset: "custom",
      ...abpMod.ABP_RAW_TWEAKS,
      reattunementTime: "short_10min",
    });

    expect(abpMod.resolveAbpPresetForTweaks(abpMod.ABP_RAW_TWEAKS)).toBe("raw_unchained");
    expect(abpMod.resolveAbpPresetForTweaks(EXPECTED_COMMUNITY_RECOMMENDED)).toBe("community_recommended");
    expect(abpMod.resolveAbpPresetForTweaks({
      ...abpMod.ABP_RAW_TWEAKS,
      specialAbilityTaxMode: "no_weapon_armor_abp",
    })).toBe("big_four_only");
    expect(abpMod.resolveAbpPresetForTweaks({
      ...abpMod.ABP_RAW_TWEAKS,
      prowessTimingMode: "smoothed_early",
    })).toBe("custom");
  });

  it("exposes abpMode and abpScope in RulesConfig optional group and wires openAbpConfig for GMs only", async () => {
    const env = createFoundrySettingsHarness({ isGM: true });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { registerSystemSettings } = await import("../../module/settings.mjs");
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { RulesConfig } = await import("../../module/applications/settings/rules.mjs");

    registerSystemSettings();

    const optionalGroup = RulesConfig.SETTINGS.find((g: { id: string }) => g.id === "optional");
    expect(optionalGroup).toBeDefined();
    expect(optionalGroup.keys).toContain("abpMode");
    expect(optionalGroup.keys).toContain("abpScope");

    // Instantiating RulesConfig must not log console.error("still visible")
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = new RulesConfig();
    expect(errSpy).not.toHaveBeenCalled();

    const gmFooter = await app._preparePartContext("footer", {}, {});
    expect(gmFooter.buttons.some((b: { action?: string }) => b.action === "openAbpConfig")).toBe(true);

    // Non-GM does not get the GM-only Configure ABP button
    env.gameMock.user.isGM = false;
    const playerFooter = await app._preparePartContext("footer", {}, {});
    expect(playerFooter.buttons.some((b: { action?: string }) => b.action === "openAbpConfig")).toBe(false);
  });

  it("adds a clean ABP preset selector to CampaignSetup defaulting to disabled", async () => {
    createFoundrySettingsHarness({ isGM: true });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { CampaignSetup, resolveCampaignSetupAbpSettings } = await import("../../module/applications/settings/campaign-setup.mjs");
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { ABP_RAW_TWEAKS, ABP_PRESET_TWEAKS } = await import("../../module/applications/settings/abp-config.mjs");

    const setup = new CampaignSetup();
    expect(setup.config.optional.abp).toBe("disabled");

    const mainCtx: Record<string, unknown> = {};
    await setup._prepareMainContext(mainCtx, {});
    const choices = mainCtx.choices as Record<string, Record<string, string>>;
    expect(Object.keys(choices.abp ?? {})).toEqual([
      "disabled",
      "raw_unchained",
      "community_recommended",
      "big_four_only",
      "no_magic_items",
    ]);

    expect(resolveCampaignSetupAbpSettings("disabled")).toEqual({
      abpMode: "disabled",
      abpScope: "pc",
      abpConfig: { preset: "raw_unchained", ...ABP_RAW_TWEAKS },
    });
    expect(resolveCampaignSetupAbpSettings("raw_unchained")).toEqual({
      abpMode: "standard",
      abpScope: "pc",
      abpConfig: { preset: "raw_unchained", ...ABP_RAW_TWEAKS },
    });
    expect(resolveCampaignSetupAbpSettings("community_recommended")).toEqual({
      abpMode: "standard",
      abpScope: "pc",
      abpConfig: { preset: "community_recommended", ...ABP_PRESET_TWEAKS.community_recommended },
    });
    expect(resolveCampaignSetupAbpSettings("big_four_only")).toEqual({
      abpMode: "standard",
      abpScope: "pc",
      abpConfig: { preset: "big_four_only", ...ABP_PRESET_TWEAKS.big_four_only },
    });
    expect(resolveCampaignSetupAbpSettings("no_magic_items")).toEqual({
      abpMode: "no_magic_items",
      abpScope: "pc",
      abpConfig: { preset: "raw_unchained", ...ABP_RAW_TWEAKS },
    });

    const hbs = fs.readFileSync(path.join(REPO_ROOT, "public/templates/apps/campaign-setup.hbs"), "utf8");
    expect(hbs).toContain('name="optional.abp"');
    expect(hbs).toContain("choices=choices.abp");
    expect(hbs).toContain('label="PF1.SETTINGS.Next.ABP.CampaignSetup.Label"');
  });

  it("enforces progressive disclosure and live preset/tweak state transitions in AbpConfig", async () => {
    const env = createFoundrySettingsHarness({ isGM: true });
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { registerSystemSettings } = await import("../../module/settings.mjs");
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const { AbpConfig, ABP_RAW_TWEAKS } = await import("../../module/applications/settings/abp-config.mjs");

    registerSystemSettings();

    // Default state: disabled + raw_unchained -> 13 toggles collapsed
    const dialog = new AbpConfig();
    const initialCtx = await dialog._preparePartContext("form", {}, {});
    expect(initialCtx.mode).toBe("disabled");
    expect(initialCtx.scope).toBe("pc");
    expect(initialCtx.preset).toBe("raw_unchained");
    expect(initialCtx.isDisabled).toBe(true);
    expect(initialCtx.isCustomPreset).toBe(false);
    expect(initialCtx.tweaksExpanded).toBe(false);
    expect(initialCtx.tweakEntries).toHaveLength(13);

    // Enable ABP and choose community_recommended -> drawer stays collapsed
    dialog._onChangeForm({}, { target: { name: "abpMode", value: "standard" } });
    dialog._onChangeForm({}, { target: { name: "preset", value: "community_recommended" } });
    const commCtx = await dialog._preparePartContext("form", {}, {});
    expect(commCtx.isDisabled).toBe(false);
    expect(commCtx.preset).toBe("community_recommended");
    expect(commCtx.tweaksExpanded).toBe(false);
    expect(commCtx.settings.specialAbilityTaxMode).toBe("separate_budget");

    // Switching preset to custom expands the 13-toggle drawer
    dialog._onChangeForm({}, { target: { name: "preset", value: "custom" } });
    const customCtx = await dialog._preparePartContext("form", {}, {});
    expect(customCtx.preset).toBe("custom");
    expect(customCtx.isCustomPreset).toBe(true);
    expect(customCtx.tweaksExpanded).toBe(true);

    // Switching back to a built-in preset collapses the drawer and applies that preset's tweaks
    dialog._onChangeForm({}, { target: { name: "preset", value: "big_four_only" } });
    const bigFourCtx = await dialog._preparePartContext("form", {}, {});
    expect(bigFourCtx.preset).toBe("big_four_only");
    expect(bigFourCtx.tweaksExpanded).toBe(false);
    expect(bigFourCtx.settings.specialAbilityTaxMode).toBe("no_weapon_armor_abp");
    expect(bigFourCtx.settings.reattunementTime).toBe("raw_24h");

    // Editing a single tweak switches preset to custom and keeps drawer open
    dialog._onChangeForm({}, { target: { name: "prowessTimingMode", value: "smoothed_early" } });
    const editedCtx = await dialog._preparePartContext("form", {}, {});
    expect(editedCtx.preset).toBe("custom");
    expect(editedCtx.tweaksExpanded).toBe(true);
    expect(editedCtx.settings.prowessTimingMode).toBe("smoothed_early");

    // Save persists all 3 world settings cleanly
    await AbpConfig.DEFAULT_OPTIONS.form.handler.call(dialog, {}, {}, {
      object: {
        abpMode: "no_magic_items",
        abpScope: "pc_and_companions",
        preset: "custom",
        specialAbilityTaxMode: "no_weapon_armor_abp",
        prowessTimingMode: "smoothed_early",
      },
    });
    expect(env.gameMock.settings.get(SYSTEM_ID, "abpMode")).toBe("no_magic_items");
    expect(env.gameMock.settings.get(SYSTEM_ID, "abpScope")).toBe("pc_and_companions");
    const savedConfig = env.gameMock.settings.get(SYSTEM_ID, "abpConfig") as { toObject: () => Record<string, unknown> };
    expect(savedConfig.toObject()).toEqual({
      preset: "custom",
      ...ABP_RAW_TWEAKS,
      specialAbilityTaxMode: "no_weapon_armor_abp",
      prowessTimingMode: "smoothed_early",
    });

    // Reset restores disabled + pc + raw_unchained + collapsed drawer
    AbpConfig.DEFAULT_OPTIONS.actions.resetForm.call(dialog, {}, {});
    const resetCtx = await dialog._preparePartContext("form", {}, {});
    expect(resetCtx.mode).toBe("disabled");
    expect(resetCtx.scope).toBe("pc");
    expect(resetCtx.preset).toBe("raw_unchained");
    expect(resetCtx.tweaksExpanded).toBe(false);
    expect(env.notifications.info).toHaveBeenCalledWith("PF1.Application.Settings.ResetConfirm", { localize: true });
  });

  it("verifies abp-config.hbs progressive disclosure markup and clean localization in lang/en.json", async () => {
    createFoundrySettingsHarness();
    // @ts-expect-error .mjs runtime module without bundled .d.ts
    const abpMod = await import("../../module/applications/settings/abp-config.mjs");

    const hbs = fs.readFileSync(path.join(REPO_ROOT, "public/templates/settings/abp-config.hbs"), "utf8");

    // Collapsible <details> drawer controlled by tweaksExpanded
    expect(hbs).toMatch(/<details[^>]*data-abp-tweaks[^>]*\{\{#if tweaksExpanded\}\}open\{\{\/if\}\}>/);
    expect(hbs).toContain("<summary>{{localize \"PF1.SETTINGS.Next.ABP.CommunityTweaks.Summary\"}}</summary>");
    expect(hbs).toContain("{{#each tweakEntries}}");

    // Zero-clutter & template hygiene invariants
    expect(hbs).not.toMatch(/(?<![a-zA-Z0-9-])style\s*=/i);
    expect(hbs).not.toMatch(/(?<![a-zA-Z0-9-])title\s*=/i);
    expect(hbs).not.toContain("{{{");
    expect(hbs).not.toContain("original_book_verified");

    // Every localization key under PF1.SETTINGS.Next.ABP.* exists in lang/en.json
    const enJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "lang/en.json"), "utf8")) as Record<string, unknown>;
    const requiredKeys: string[] = [
      "PF1.SETTINGS.Next.ABP.ConfigMenu.Title",
      "PF1.SETTINGS.Next.ABP.ConfigMenu.Button",
      "PF1.SETTINGS.Next.ABP.ConfigMenu.Hint",
      "PF1.SETTINGS.Next.ABP.Config.Label",
      "PF1.SETTINGS.Next.ABP.Config.Hint",
      "PF1.SETTINGS.Next.ABP.Mode.Label",
      "PF1.SETTINGS.Next.ABP.Mode.Hint",
      ...Object.values(abpMod.ABP_MODE_CHOICES as Record<string, string>),
      "PF1.SETTINGS.Next.ABP.Scope.Label",
      "PF1.SETTINGS.Next.ABP.Scope.Hint",
      ...Object.values(abpMod.ABP_SCOPE_CHOICES as Record<string, string>),
      "PF1.SETTINGS.Next.ABP.Preset.Label",
      "PF1.SETTINGS.Next.ABP.Preset.Hint",
      ...Object.values(abpMod.ABP_PRESET_CHOICES as Record<string, string>),
      ...(abpMod.ABP_PRESET_IDS as string[]).map((p) => `PF1.SETTINGS.Next.ABP.Preset.Summaries.${p}`),
      "PF1.SETTINGS.Next.ABP.CommunityTweaks.Summary",
      "PF1.SETTINGS.Next.ABP.CommunityTweaks.Hint",
      "PF1.SETTINGS.Next.ABP.CampaignSetup.Label",
      ...Object.values(abpMod.ABP_CAMPAIGN_SETUP_CHOICES as Record<string, string>),
    ];

    for (const tweakKey of abpMod.ABP_TWEAK_KEYS as string[]) {
      requiredKeys.push(
        `PF1.SETTINGS.Next.ABP.Tweaks.${tweakKey}.Label`,
        `PF1.SETTINGS.Next.ABP.Tweaks.${tweakKey}.Hint`,
        ...Object.values(abpMod.ABP_TWEAK_CHOICES[tweakKey] as Record<string, string>),
      );
    }

    for (const locKey of requiredKeys) {
      const value = getNestedLocalization(enJson, locKey);
      expect(typeof value === "string" && value.trim().length > 0, `Missing or empty localization key: ${locKey}`).toBe(true);
    }
  });
});
