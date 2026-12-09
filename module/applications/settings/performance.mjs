import { AbstractSettingsApplication } from "@root/applications/settings/abstract/abstract-settings.mjs";

/**
 * Data model for performance settings
 *
 * @hideconstructor
 */
export class PerformanceConfigModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      reachLimit: new fields.NumberField({
        integer: true,
        min: 0,
        initial: 60,
        max: 300,
        step: 1,
        label: "PF1.Application.Settings.Performance.Options.reachLimit.Label",
        hint: "PF1.Application.Settings.Performance.Options.reachLimit.Hint",
      }),
    };
  }
}

/**
 * An application that lets the user configure performance-related settings.
 *
 * @hideconstructor
 */
export class PerformanceConfig extends AbstractSettingsApplication {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    configKey: "performance",
    phraseKey: "PF1.Application.Settings.Performance",
    model: PerformanceConfigModel,
    classes: ["performance-config"],
    window: {
      icon: "fa-solid fa-gauge",
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/settings/performance.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };
}
