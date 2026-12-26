import * as PF1CONST from "../../const.mjs";
import { ABP_CAMPAIGN_SETUP_CHOICES, getAbpPresetConfig } from "./abp-config.mjs";

const { api } = foundry.applications;

/**
 * Resolve a Campaign Setup quick ABP selection into world `abpMode`, `abpScope`, and `abpConfig` payloads.
 *
 * @param {string} selection
 * @returns {{ abpMode: string, abpScope: string, abpConfig: Record<string, string> }}
 */
export function resolveCampaignSetupAbpSettings(selection) {
  switch (selection) {
    case "raw_unchained":
      return {
        abpMode: "standard",
        abpScope: "pc",
        abpConfig: getAbpPresetConfig("raw_unchained"),
      };
    case "community_recommended":
      return {
        abpMode: "standard",
        abpScope: "pc",
        abpConfig: getAbpPresetConfig("community_recommended"),
      };
    case "big_four_only":
      return {
        abpMode: "standard",
        abpScope: "pc",
        abpConfig: getAbpPresetConfig("big_four_only"),
      };
    case "no_magic_items":
      return {
        abpMode: "no_magic_items",
        abpScope: "pc",
        abpConfig: getAbpPresetConfig("raw_unchained"),
      };
    default:
      return {
        abpMode: "disabled",
        abpScope: "pc",
        abpConfig: getAbpPresetConfig("raw_unchained"),
      };
  }
}

/**
 * Campaign Setup
 */
export class CampaignSetup extends api.HandlebarsApplicationMixin(api.ApplicationV2) {
  #resolvers = Promise.withResolvers();
  get promise() {
    return this.#resolvers.promise;
  }

  /**
   * Configuration state tracker
   */
  config = {
    health: {
      pc: "manual",
      npc: "manual",
      woundThresholds: false,
      woundsAndVigor: false,
    },
    experience: "medium",
    systemOfUnits: "imperial",
    optional: {
      revisedActionEconomy: false,
      fractionalBaseBonuses: false,
      skills: "core",
      abp: "disabled",
    },
    options: {
      obfuscateDCs: false,
      obfuscateRolls: false,
    },
    houseRules: {
      weightlessCurrency: false,
    },
  };

  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "campaign-setup",
    classes: ["pf1", "settings", "campaign-setup", "standard-form"],
    window: {
      icon: "fa-solid fa-book-atlas",
      title: "PF1.Application.Settings.Campaign.Title",
    },
    position: {
      width: 460,
    },
    actions: {
      dismiss: this.#onDismiss,
    },
    form: {
      handler: this.#onSave,
      closeOnSubmit: true,
    },
  };

  static PARTS = {
    main: {
      template: "systems/pf1-next/templates/apps/campaign-setup.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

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

    switch (partId) {
      case "main":
        this._prepareMainContext(context, options);
        break;
      case "footer":
        context.buttons = [
          {
            default: true,
            type: "submit",
            label: "SETTINGS.Save",
            icon: "fa-solid fa-floppy-disk",
          },
          {
            action: "dismiss",
            type: "button",
            label: "PF1.Application.Settings.Campaign.Dismiss",
            icon: "fa-solid fa-ban",
          },
        ];
        break;
    }

    return context;
  }

  /**
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  async _prepareMainContext(context, options) {
    context.config = this.config;

    context.id = this.id;

    context.fields = {
      boolean: new foundry.data.fields.BooleanField(),
      string: new foundry.data.fields.StringField(),
    };

    context.choices = {
      health: {
        manual: "PF1.Application.Settings.Campaign.Health.manual",
        avg: "PF1.Application.Settings.Campaign.Health.avg",
        max: "PF1.Application.Settings.Campaign.Health.max",
      },
      experience: {
        disabled: _loc("PF1.Disabled"),
        ...pf1.applications.settings.ExperienceConfigModel.schema.fields.track.choices,
      },
      systemOfUnits: {
        imperial: "PF1.SETTINGS.Units.Imperial",
        metric: "PF1.SETTINGS.Units.Metric",
      },
      skillsets: Object.entries(pf1.config.skillPresets).map(([id, preset]) => ({
        value: id,
        label: preset.label,
      })),
      abp: ABP_CAMPAIGN_SETUP_CHOICES,
    };

    delete context.choices.experience.custom; // Custom XP not available here
  }

  /** @override */
  _onChangeForm(formConfig, event) {
    switch (event.target.name) {
      case "health.woundThresholds":
        // Disable W&V if wound thresholds is enabled
        this.form["health.woundsAndVigor"].disabled = event.target.checked;
        break;
    }

    super._onChangeForm(formConfig, event);
  }

  _getClassHealthConfig(type) {
    switch (type) {
      case "manual":
        return {
          "base.auto": false,
          "racial.auto": false,
          "npc.auto": false,
        };
      case "max":
        return {
          "base.auto": true,
          "base.rate": 1,
          "racial.auto": true,
          "racial.rate": 1,
          "npc.auto": true,
          "npc.rate": 1,
        };
      case "avg":
        return {
          "base.auto": true,
          "base.rate": 0.5,
          "base.maximized": true,
          "racial.auto": true,
          "racial.rate": 0.5,
          "racial.maximized": false,
          "npc.auto": true,
          "npc.rate": 0.5,
          "npc.maximized": false,
        };
    }
  }

  /**
   * @this {CampaignSetup}
   * @param {PointerEvent} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static async #onSave(event, form, formData) {
    for (const el of this.window.content.querySelectorAll(":is(input,select,button)")) {
      el.disabled = true;
    }

    formData = foundry.utils.expandObject(formData.object);

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const health = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig").toObject();
    health.pc.rules.woundThresholds = formData.health.woundThresholds;
    health.pc.rules.woundsAndVigor = formData.health.woundsAndVigor ?? false;
    health.npc.rules.woundThresholds = formData.health.woundThresholds;
    health.npc.rules.woundsAndVigor = formData.health.woundsAndVigor ?? false;

    const pcClsHpCfg = this._getClassHealthConfig(formData.health.pc);
    foundry.utils.mergeObject(health.pc.classes, pcClsHpCfg);
    const npcClsHpCfg = this._getClassHealthConfig(formData.health.npc);
    foundry.utils.mergeObject(health.npc.classes, npcClsHpCfg);

    health.maximized = 1;
    health.rounding = "down";

    const pHP = game.settings.set(PF1CONST.SYSTEM_ID, "healthConfig", health);

    const experience = game.settings.get(PF1CONST.SYSTEM_ID, "experienceConfig").toObject();
    if (formData.experience === "disabled") {
      experience.disable = true;
    }
    else {
      experience.disable = false;
      experience.track = formData.experience;
    }
    const pXP = game.settings.set(PF1CONST.SYSTEM_ID, "experienceConfig", experience);

    const pAE = game.settings.set(PF1CONST.SYSTEM_ID, "unchainedActionEconomy", formData.optional.revisedActionEconomy);
    const pFBB = game.settings.set(PF1CONST.SYSTEM_ID, "useFractionalBaseBonuses", formData.optional.fractionalBaseBonuses);

    const abpSettings = resolveCampaignSetupAbpSettings(formData.optional?.abp ?? "disabled");
    const pAbpMode = game.settings.set(PF1CONST.SYSTEM_ID, "abpMode", abpSettings.abpMode);
    const pAbpScope = game.settings.set(PF1CONST.SYSTEM_ID, "abpScope", abpSettings.abpScope);
    const pAbpConfig = game.settings.set(PF1CONST.SYSTEM_ID, "abpConfig", abpSettings.abpConfig);

    const skPreset = pf1.config.skillPresets[formData.optional.skills];
    const skillConfig = {
      packs: [...skPreset.packs],
      background: skPreset.background ?? false,
      consolidated: skPreset.consolidated ?? false,
      sets: skPreset.sets ?? false,
    };
    const pSP = game.settings.set(PF1CONST.SYSTEM_ID, "skills", skillConfig);

    const pU = game.settings.set(PF1CONST.SYSTEM_ID, "units", formData.systemOfUnits);
    const pOIR = game.settings.set(PF1CONST.SYSTEM_ID, "obscureInlineRolls", formData.options.obfuscateRolls);
    const pODC = game.settings.set(PF1CONST.SYSTEM_ID, "obscureSaveDCs", formData.options.obfuscateDCs);

    const pCW = game.settings.set(PF1CONST.SYSTEM_ID, "coinWeight", formData.weightlessCurrency ? 0 : game.settings.settings.get(`${PF1CONST.SYSTEM_ID}.coinWeight`).default);

    await Promise.all([pHP, pXP, pAE, pFBB, pAbpMode, pAbpScope, pAbpConfig, pSP, pU, pOIR, pODC, pCW]);

    await this._doEvent(this._onSave, { async: true, handlerArgs: [formData], eventName: "save" });

    await game.settings.set(PF1CONST.SYSTEM_ID, "firstLaunch", false);

    console.debug("PF1 | Campaign configured.");

    await this.close();

    foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true });
  }

  /**
   * Function for modules to piggyback on if they need async handling.
   *
   * @param {object} formData
   */
  async _onSave(formData) {}

  /**
   * @this {CampaignSetup}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static #onDismiss(event, target) {
    game.settings.set(PF1CONST.SYSTEM_ID, "firstLaunch", false);
    console.debug("PF1 | Campaign setup dismissed.");
    this.close({ force: true });
  }

  /** @override */
  _onClose(options) {
    super._onClose(options);

    this.#resolvers.resolve();
  }

  /**
   * Open the app and wait for it to close.
   *
   * @returns {Promise<void>}
   */
  static open() {
    const app = new this();
    app.render(true);
    return app.promise;
  }
}
