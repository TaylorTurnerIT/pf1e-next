import * as PF1CONST from "../../const.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Valid world ABP mode identifiers (matches `module/rules/abp-engine.ts`).
 */
export const ABP_MODES = Object.freeze(["disabled", "standard", "no_magic_items"]);

/**
 * Localized choice map for `abpMode`.
 */
export const ABP_MODE_CHOICES = Object.freeze({
  disabled: "PF1.SETTINGS.Next.ABP.Mode.Choices.disabled",
  standard: "PF1.SETTINGS.Next.ABP.Mode.Choices.standard",
  no_magic_items: "PF1.SETTINGS.Next.ABP.Mode.Choices.no_magic_items",
});

/**
 * Valid world ABP actor scope identifiers (matches `module/rules/abp-engine.ts`).
 */
export const ABP_SCOPES = Object.freeze(["pc", "pc_and_companions", "all"]);

/**
 * Localized choice map for `abpScope`.
 */
export const ABP_SCOPE_CHOICES = Object.freeze({
  pc: "PF1.SETTINGS.Next.ABP.Scope.Choices.pc",
  pc_and_companions: "PF1.SETTINGS.Next.ABP.Scope.Choices.pc_and_companions",
  all: "PF1.SETTINGS.Next.ABP.Scope.Choices.all",
});

/**
 * Valid ABP preset identifiers (matches `module/rules/abp-engine.ts`).
 */
export const ABP_PRESET_IDS = Object.freeze([
  "raw_unchained",
  "community_recommended",
  "big_four_only",
  "custom",
]);

/**
 * Localized choice map for `abpConfig.preset`.
 */
export const ABP_PRESET_CHOICES = Object.freeze({
  raw_unchained: "PF1.SETTINGS.Next.ABP.Preset.Choices.raw_unchained",
  community_recommended: "PF1.SETTINGS.Next.ABP.Preset.Choices.community_recommended",
  big_four_only: "PF1.SETTINGS.Next.ABP.Preset.Choices.big_four_only",
  custom: "PF1.SETTINGS.Next.ABP.Preset.Choices.custom",
});

/**
 * Localized choice map for the Campaign Setup quick selector.
 */
export const ABP_CAMPAIGN_SETUP_CHOICES = Object.freeze({
  disabled: "PF1.SETTINGS.Next.ABP.CampaignSetup.Choices.disabled",
  raw_unchained: "PF1.SETTINGS.Next.ABP.CampaignSetup.Choices.raw_unchained",
  community_recommended: "PF1.SETTINGS.Next.ABP.CampaignSetup.Choices.community_recommended",
  big_four_only: "PF1.SETTINGS.Next.ABP.CampaignSetup.Choices.big_four_only",
  no_magic_items: "PF1.SETTINGS.Next.ABP.CampaignSetup.Choices.no_magic_items",
});

/**
 * Canonical ordered list of all 13 `AbpTweaksConfig` keys.
 */
export const ABP_TWEAK_KEYS = Object.freeze([
  "specialAbilityTaxMode",
  "naturalAttackAttunement",
  "weaponAttunementScope",
  "armorShieldAttunementScope",
  "reattunementTime",
  "unarmoredArmorAttunement",
  "intProwessSkillRanks",
  "prowessAllocationMode",
  "prowessTimingMode",
  "prowessRetrainingPolicy",
  "companionAbpMode",
  "classFeatureCompensation",
  "bigSixItemPolicy",
]);

/**
 * Allowed enum choices and localization keys for each of the 13 `AbpTweaksConfig` keys.
 */
export const ABP_TWEAK_CHOICES = Object.freeze({
  specialAbilityTaxMode: Object.freeze({
    raw_subtract: "PF1.SETTINGS.Next.ABP.Tweaks.specialAbilityTaxMode.Choices.raw_subtract",
    separate_budget: "PF1.SETTINGS.Next.ABP.Tweaks.specialAbilityTaxMode.Choices.separate_budget",
    no_weapon_armor_abp: "PF1.SETTINGS.Next.ABP.Tweaks.specialAbilityTaxMode.Choices.no_weapon_armor_abp",
  }),
  naturalAttackAttunement: Object.freeze({
    raw_none: "PF1.SETTINGS.Next.ABP.Tweaks.naturalAttackAttunement.Choices.raw_none",
    mark_seifter_split: "PF1.SETTINGS.Next.ABP.Tweaks.naturalAttackAttunement.Choices.mark_seifter_split",
    all_wielded_and_natural: "PF1.SETTINGS.Next.ABP.Tweaks.naturalAttackAttunement.Choices.all_wielded_and_natural",
  }),
  weaponAttunementScope: Object.freeze({
    raw_single_or_split: "PF1.SETTINGS.Next.ABP.Tweaks.weaponAttunementScope.Choices.raw_single_or_split",
    twf_full_parity: "PF1.SETTINGS.Next.ABP.Tweaks.weaponAttunementScope.Choices.twf_full_parity",
    weapon_type_group: "PF1.SETTINGS.Next.ABP.Tweaks.weaponAttunementScope.Choices.weapon_type_group",
    all_wielded_unified: "PF1.SETTINGS.Next.ABP.Tweaks.weaponAttunementScope.Choices.all_wielded_unified",
  }),
  armorShieldAttunementScope: Object.freeze({
    raw_single_or_split: "PF1.SETTINGS.Next.ABP.Tweaks.armorShieldAttunementScope.Choices.raw_single_or_split",
    shield_full_parity: "PF1.SETTINGS.Next.ABP.Tweaks.armorShieldAttunementScope.Choices.shield_full_parity",
  }),
  reattunementTime: Object.freeze({
    raw_24h: "PF1.SETTINGS.Next.ABP.Tweaks.reattunementTime.Choices.raw_24h",
    rest_8h: "PF1.SETTINGS.Next.ABP.Tweaks.reattunementTime.Choices.rest_8h",
    short_10min: "PF1.SETTINGS.Next.ABP.Tweaks.reattunementTime.Choices.short_10min",
    instant_equipped: "PF1.SETTINGS.Next.ABP.Tweaks.reattunementTime.Choices.instant_equipped",
  }),
  unarmoredArmorAttunement: Object.freeze({
    raw_clothing_only: "PF1.SETTINGS.Next.ABP.Tweaks.unarmoredArmorAttunement.Choices.raw_clothing_only",
    stacks_with_mage_armor: "PF1.SETTINGS.Next.ABP.Tweaks.unarmoredArmorAttunement.Choices.stacks_with_mage_armor",
  }),
  intProwessSkillRanks: Object.freeze({
    raw_no_extra_ranks: "PF1.SETTINGS.Next.ABP.Tweaks.intProwessSkillRanks.Choices.raw_no_extra_ranks",
    headband_tied_skills: "PF1.SETTINGS.Next.ABP.Tweaks.intProwessSkillRanks.Choices.headband_tied_skills",
    free_permanent_ranks: "PF1.SETTINGS.Next.ABP.Tweaks.intProwessSkillRanks.Choices.free_permanent_ranks",
  }),
  prowessAllocationMode: Object.freeze({
    raw_split_pools: "PF1.SETTINGS.Next.ABP.Tweaks.prowessAllocationMode.Choices.raw_split_pools",
    unified_flexible_pool: "PF1.SETTINGS.Next.ABP.Tweaks.prowessAllocationMode.Choices.unified_flexible_pool",
  }),
  prowessTimingMode: Object.freeze({
    raw_unchained: "PF1.SETTINGS.Next.ABP.Tweaks.prowessTimingMode.Choices.raw_unchained",
    smoothed_early: "PF1.SETTINGS.Next.ABP.Tweaks.prowessTimingMode.Choices.smoothed_early",
  }),
  prowessRetrainingPolicy: Object.freeze({
    raw_locked: "PF1.SETTINGS.Next.ABP.Tweaks.prowessRetrainingPolicy.Choices.raw_locked",
    downtime_retrain: "PF1.SETTINGS.Next.ABP.Tweaks.prowessRetrainingPolicy.Choices.downtime_retrain",
    level_up_respec: "PF1.SETTINGS.Next.ABP.Tweaks.prowessRetrainingPolicy.Choices.level_up_respec",
  }),
  companionAbpMode: Object.freeze({
    none: "PF1.SETTINGS.Next.ABP.Tweaks.companionAbpMode.Choices.none",
    edl_minus_4: "PF1.SETTINGS.Next.ABP.Tweaks.companionAbpMode.Choices.edl_minus_4",
    shared_master_attunement: "PF1.SETTINGS.Next.ABP.Tweaks.companionAbpMode.Choices.shared_master_attunement",
    companion_items_allowed: "PF1.SETTINGS.Next.ABP.Tweaks.companionAbpMode.Choices.companion_items_allowed",
  }),
  classFeatureCompensation: Object.freeze({
    raw_no_change: "PF1.SETTINGS.Next.ABP.Tweaks.classFeatureCompensation.Choices.raw_no_change",
    convert_to_special_abilities: "PF1.SETTINGS.Next.ABP.Tweaks.classFeatureCompensation.Choices.convert_to_special_abilities",
  }),
  bigSixItemPolicy: Object.freeze({
    stacking_only: "PF1.SETTINGS.Next.ABP.Tweaks.bigSixItemPolicy.Choices.stacking_only",
    suppress_big_six_bonuses: "PF1.SETTINGS.Next.ABP.Tweaks.bigSixItemPolicy.Choices.suppress_big_six_bonuses",
  }),
});

/**
 * Strict Pathfinder Unchained RAW default values for all 13 `AbpTweaksConfig` keys.
 */
export const ABP_RAW_TWEAKS = Object.freeze({
  specialAbilityTaxMode: "raw_subtract",
  naturalAttackAttunement: "raw_none",
  weaponAttunementScope: "raw_single_or_split",
  armorShieldAttunementScope: "raw_single_or_split",
  reattunementTime: "raw_24h",
  unarmoredArmorAttunement: "raw_clothing_only",
  intProwessSkillRanks: "raw_no_extra_ranks",
  prowessAllocationMode: "raw_split_pools",
  prowessTimingMode: "raw_unchained",
  prowessRetrainingPolicy: "raw_locked",
  companionAbpMode: "none",
  classFeatureCompensation: "raw_no_change",
  bigSixItemPolicy: "stacking_only",
});

/**
 * Built-in preset tweak profiles (matches `ABP_PRESET_TWEAKS` in `module/rules/abp-engine.ts`).
 */
export const ABP_PRESET_TWEAKS = Object.freeze({
  raw_unchained: Object.freeze({ ...ABP_RAW_TWEAKS }),
  community_recommended: Object.freeze({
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
  }),
  big_four_only: Object.freeze({
    ...ABP_RAW_TWEAKS,
    specialAbilityTaxMode: "no_weapon_armor_abp",
  }),
  custom: Object.freeze({ ...ABP_RAW_TWEAKS }),
});

const BUILTIN_PRESET_IDS = Object.freeze([
  "raw_unchained",
  "community_recommended",
  "big_four_only",
]);

/**
 * Build a complete `{ preset, ...tweaks }` plain object for a given ABP preset ID.
 *
 * @param {string} presetId
 * @returns {Record<string, string>}
 */
export function getAbpPresetConfig(presetId) {
  const validPreset = ABP_PRESET_IDS.includes(presetId) ? presetId : "raw_unchained";
  return {
    preset: validPreset,
    ...ABP_PRESET_TWEAKS[validPreset],
  };
}

/**
 * Determine whether a tweak dictionary matches one of the built-in presets or is `"custom"`.
 *
 * @param {Record<string, unknown>} tweaks
 * @returns {"raw_unchained" | "community_recommended" | "big_four_only" | "custom"}
 */
export function resolveAbpPresetForTweaks(tweaks) {
  if (!tweaks || typeof tweaks !== "object") return "raw_unchained";

  for (const presetId of BUILTIN_PRESET_IDS) {
    const profile = ABP_PRESET_TWEAKS[presetId];
    if (ABP_TWEAK_KEYS.every((key) => tweaks[key] === profile[key])) {
      return presetId;
    }
  }

  return "custom";
}

/**
 * Normalize raw/partial ABP configuration input into a validated `{ preset, ...13 tweaks }` object.
 *
 * @param {unknown} source
 * @returns {Record<string, string>}
 */
export function normalizeAbpConfigData(source) {
  const raw = source && typeof source === "object"
    ? (typeof source.toObject === "function" ? source.toObject() : source)
    : {};

  const nestedTweaks = raw.tweaks && typeof raw.tweaks === "object" ? raw.tweaks : null;
  const requestedPreset = ABP_PRESET_IDS.includes(raw.preset) ? raw.preset : "raw_unchained";
  const presetFallback = ABP_PRESET_TWEAKS[requestedPreset];

  const resolvedTweaks = {};
  for (const key of ABP_TWEAK_KEYS) {
    const candidate = raw[key] ?? nestedTweaks?.[key];
    const validChoices = ABP_TWEAK_CHOICES[key];
    resolvedTweaks[key] = typeof candidate === "string" && Object.hasOwn(validChoices, candidate)
      ? candidate
      : presetFallback[key];
  }

  const effectivePreset = requestedPreset === "custom"
    ? "custom"
    : resolveAbpPresetForTweaks(resolvedTweaks);

  return {
    preset: effectivePreset,
    ...resolvedTweaks,
  };
}

/**
 * Data model for world Automatic Bonus Progression settings (`abpConfig`).
 *
 * @hideconstructor
 */
export class AbpConfigModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    const schema = {
      preset: new fields.StringField({
        initial: "raw_unchained",
        required: true,
        blank: false,
        choices: { ...ABP_PRESET_CHOICES },
        label: "PF1.SETTINGS.Next.ABP.Preset.Label",
        hint: "PF1.SETTINGS.Next.ABP.Preset.Hint",
      }),
    };

    for (const key of ABP_TWEAK_KEYS) {
      schema[key] = new fields.StringField({
        initial: ABP_RAW_TWEAKS[key],
        required: true,
        blank: false,
        choices: { ...ABP_TWEAK_CHOICES[key] },
        label: `PF1.SETTINGS.Next.ABP.Tweaks.${key}.Label`,
        hint: `PF1.SETTINGS.Next.ABP.Tweaks.${key}.Hint`,
      });
    }

    return schema;
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    if (source && typeof source === "object") {
      if (source.tweaks && typeof source.tweaks === "object") {
        for (const key of ABP_TWEAK_KEYS) {
          if (source[key] === undefined && source.tweaks[key] !== undefined) {
            source[key] = source.tweaks[key];
          }
        }
        delete source.tweaks;
      }

      const presetId = source.preset;
      if (presetId && presetId !== "custom" && Object.hasOwn(ABP_PRESET_TWEAKS, presetId)) {
        const presetTweaks = ABP_PRESET_TWEAKS[presetId];
        for (const key of ABP_TWEAK_KEYS) {
          if (source[key] === undefined) {
            source[key] = presetTweaks[key];
          }
        }
      }
    }

    return super.migrateData(source, ...args);
  }

  /**
   * Return a plain object containing only the 13 `AbpTweaksConfig` keys.
   *
   * @returns {Record<string, string>}
   */
  get tweaks() {
    const out = {};
    for (const key of ABP_TWEAK_KEYS) {
      out[key] = this[key];
    }
    return out;
  }
}

/**
 * Automatic Bonus Progression world settings configuration dialog.
 *
 * Uses progressive disclosure: the 13 modular Community Tweaks remain collapsed
 * inside a disclosure drawer unless the `"custom"` preset is selected or the GM
 * explicitly expands the drawer.
 *
 * @hideconstructor
 */
export class AbpConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {boolean} */
  #initialized = false;

  /** @type {string} */
  #mode = "disabled";

  /** @type {string} */
  #scope = "pc";

  /** @type {AbpConfigModel | null} */
  #config = null;

  /** @type {boolean} */
  #tweaksExpanded = false;

  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "pf1-abp-config",
    classes: ["pf1", "settings", "abp-config", "standard-form"],
    window: {
      icon: "fa-solid fa-sliders",
      title: "PF1.SETTINGS.Next.ABP.ConfigMenu.Title",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 560,
    },
    actions: {
      resetForm: this._onReset,
    },
    form: {
      handler: this._onSave,
      submitOnChange: false,
      closeOnSubmit: true,
    },
  };

  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/settings/abp-config.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * Load current world settings once before first render.
   *
   * @internal
   */
  _ensureInitialized() {
    if (this.#initialized) return;

    const rawMode = game.settings.get(PF1CONST.SYSTEM_ID, "abpMode");
    const rawScope = game.settings.get(PF1CONST.SYSTEM_ID, "abpScope");
    const rawConfig = game.settings.get(PF1CONST.SYSTEM_ID, "abpConfig");

    this.#mode = ABP_MODES.includes(rawMode) ? rawMode : "disabled";
    this.#scope = ABP_SCOPES.includes(rawScope) ? rawScope : "pc";
    this.#config = new AbpConfigModel(normalizeAbpConfigData(rawConfig));
    this.#tweaksExpanded = this.#config.preset === "custom";
    this.#initialized = true;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    context.id = this.id;

    switch (partId) {
      case "form": {
        this._ensureInitialized();
        const { fields } = foundry.data;
        const schemaFields = this.#config.schema.fields;
        const isDisabled = this.#mode === "disabled";
        const isCustomPreset = this.#config.preset === "custom";
        const tweaksExpanded = isCustomPreset || this.#tweaksExpanded;

        Object.assign(context, {
          mode: this.#mode,
          scope: this.#scope,
          preset: this.#config.preset,
          settings: this.#config,
          fields: schemaFields,
          modeField: new fields.StringField({
            initial: "disabled",
            required: true,
            blank: false,
            choices: ABP_MODE_CHOICES,
            label: "PF1.SETTINGS.Next.ABP.Mode.Label",
            hint: "PF1.SETTINGS.Next.ABP.Mode.Hint",
          }),
          scopeField: new fields.StringField({
            initial: "pc",
            required: true,
            blank: false,
            choices: ABP_SCOPE_CHOICES,
            label: "PF1.SETTINGS.Next.ABP.Scope.Label",
            hint: "PF1.SETTINGS.Next.ABP.Scope.Hint",
          }),
          isDisabled,
          isCustomPreset,
          tweaksExpanded,
          presetSummary: `PF1.SETTINGS.Next.ABP.Preset.Summaries.${this.#config.preset}`,
          tweakEntries: ABP_TWEAK_KEYS.map((key) => ({
            key,
            field: schemaFields[key],
            value: this.#config[key],
          })),
          isGM: Boolean(game.user?.isGM),
        });
        break;
      }
      case "footer":
        context.buttons = [
          { type: "button", label: "SETTINGS.Reset", icon: "fa-solid fa-arrows-rotate", action: "resetForm" },
          { type: "submit", label: "SETTINGS.Save", icon: "fa-solid fa-floppy-disk" },
        ];
        break;
    }

    return context;
  }

  /** @override */
  _onRender(context, options) {
    super._onRender(context, options);

    const details = this.element?.querySelector("details[data-abp-tweaks]");
    if (details) {
      details.addEventListener("toggle", () => {
        this.#tweaksExpanded = Boolean(details.open);
      });
    }

    if (!game.user?.isGM && this.form) {
      for (const elem of this.form.elements) {
        if (!this.window?.content || this.window.content.contains(elem)) {
          elem.disabled = true;
        }
      }
    }
  }

  /**
   * Handle live form changes for mode, scope, preset, and individual community tweaks.
   *
   * @override
   * @param {object} formConfig
   * @param {Event} event
   */
  _onChangeForm(formConfig, event) {
    this._ensureInitialized();

    const target = event?.target;
    if (!target?.name) return;

    const { name, value } = target;

    if (name === "abpMode" && ABP_MODES.includes(value)) {
      this.#mode = value;
    }
    else if (name === "abpScope" && ABP_SCOPES.includes(value)) {
      this.#scope = value;
    }
    else if (name === "preset" && ABP_PRESET_IDS.includes(value)) {
      if (value === "custom") {
        this.#config.updateSource({ preset: "custom" });
        this.#tweaksExpanded = true;
      }
      else {
        this.#config.updateSource({
          preset: value,
          ...ABP_PRESET_TWEAKS[value],
        });
        this.#tweaksExpanded = false;
      }
    }
    else if (ABP_TWEAK_KEYS.includes(name) && Object.hasOwn(ABP_TWEAK_CHOICES[name], value)) {
      this.#config.updateSource({ [name]: value });
      const matchedPreset = resolveAbpPresetForTweaks(this.#config);
      this.#config.updateSource({ preset: matchedPreset });
      this.#tweaksExpanded = true;
    }

    this.render({ parts: ["form"] });
  }

  /**
   * Reset all ABP settings in the dialog back to disabled / RAW defaults.
   *
   * @this {AbpConfig}
   * @param {PointerEvent} _event
   * @param {HTMLElement} _target
   */
  static _onReset(_event, _target) {
    this.#mode = "disabled";
    this.#scope = "pc";
    this.#config = new AbpConfigModel();
    this.#tweaksExpanded = false;
    this.#initialized = true;

    ui.notifications?.info("PF1.Application.Settings.ResetConfirm", { localize: true });
    this.render({ parts: ["form"] });
  }

  /**
   * Persist `abpMode`, `abpScope`, and `abpConfig` world settings.
   *
   * @this {AbpConfig}
   * @param {SubmitEvent} _event
   * @param {HTMLFormElement} _form
   * @param {foundry.applications.ux.FormDataExtended} formData
   * @returns {Promise<void>}
   */
  static async _onSave(_event, _form, formData) {
    this._ensureInitialized();

    const submitted = foundry.utils.expandObject(formData?.object ?? {});
    const nextMode = ABP_MODES.includes(submitted.abpMode) ? submitted.abpMode : this.#mode;
    const nextScope = ABP_SCOPES.includes(submitted.abpScope) ? submitted.abpScope : this.#scope;

    const baseConfig = typeof this.#config.toObject === "function"
      ? this.#config.toObject()
      : normalizeAbpConfigData(this.#config);

    // If a built-in preset was submitted without changing individual tweaks, respect the preset's profile
    const nextConfig = normalizeAbpConfigData({
      ...baseConfig,
      ...submitted,
    });

    await Promise.all([
      game.settings.set(PF1CONST.SYSTEM_ID, "abpMode", nextMode),
      game.settings.set(PF1CONST.SYSTEM_ID, "abpScope", nextScope),
      game.settings.set(PF1CONST.SYSTEM_ID, "abpConfig", nextConfig),
    ]);
  }
}
