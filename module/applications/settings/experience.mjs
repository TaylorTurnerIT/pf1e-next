import { AbstractSettingsApplication } from "@root/applications/settings/abstract/abstract-settings.mjs";

import { FormulaField } from "@datafields/formula-field.mjs";

/**
 * Data model for Experience settings
 *
 * @hideconstructor
 */
export class ExperienceConfigModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      disable: new fields.BooleanField({
        initial: false,
        label: "PF1.Application.Settings.Experience.Disable",
        hint: "PF1.Application.Settings.Experience.DisableHint",
      }),
      track: new fields.StringField({
        initial: "medium",
        choices: {
          fast: "PF1.Application.Settings.Experience.Track.Options.fast",
          medium: "PF1.Application.Settings.Experience.Track.Options.medium",
          slow: "PF1.Application.Settings.Experience.Track.Options.slow",
          custom: "PF1.Application.Settings.Experience.Track.Options.Custom",
        },
        label: "PF1.Application.Settings.Experience.Track.Label",
        hint: "PF1.Application.Settings.Experience.Track.Hint",
      }),
      custom: new fields.SchemaField({
        formula: new FormulaField({
          label: "PF1.Formula",
          placeholder: "PF1.Application.Settings.Experience.Track.CustomPlaceholder",
          hint: "PF1.Application.Settings.Experience.Track.CustomUsage",
        }),
      }),
      openDistributor: new fields.BooleanField({
        initial: true,
        label: "PF1.Application.Settings.Experience.Distributor",
        hint: "PF1.Application.Settings.Experience.DistributorHint",
      }),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    source.disable ??= source.disableExperienceTracking;
    if (source.track === "customFormula") source.track = "custom";
    source.openDistributor ??= source.openXpDistributor;

    return super.migrateData(source, ...args);
  }
}

/**
 * An application that lets the user configure experience related settings.
 *
 * @hideconstructor
 */
export class ExperienceConfig extends AbstractSettingsApplication {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    configKey: "experienceConfig",
    phraseKey: "PF1.Application.Settings.Experience",
    model: ExperienceConfigModel,
    classes: ["experience-config"],
    window: {
      icon: "fa-solid fa-book",
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/settings/experience.hbs",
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
  async _preparePartContext(partId, context) {
    context = await super._preparePartContext(partId, context);
    if (partId !== "form") return context;

    Object.assign(context, {
      enabled: this.settings.disable !== true,
      hasCustomFormula: this.settings.track === "custom",
    });

    return context;
  }
}
