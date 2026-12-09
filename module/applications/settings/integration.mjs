import { AbstractSettingsApplication } from "@root/applications/settings/abstract/abstract-settings.mjs";

/**
 * Data model for integration settings
 *
 * @hideconstructor
 */
export class IntegrationConfigModel extends foundry.abstract.DataModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      diceSoNice: new fields.BooleanField({
        initial: true,
        label: "PF1.Application.Settings.Integration.Modules.dice-so-nice.Label",
        hint: "PF1.Application.Settings.Integration.Modules.dice-so-nice.Info",
      }),
      babele: new fields.BooleanField({
        initial: true,
        label: "PF1.Application.Settings.Integration.Modules.babele.Label",
        hint: "PF1.Application.Settings.Integration.Modules.babele.Info",
      }),
    };
  }
}

/**
 * An application that lets the user configure module integration related settings.
 *
 * @hideconstructor
 */
export class IntegrationConfig extends AbstractSettingsApplication {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    configKey: "integration",
    phraseKey: "PF1.Application.Settings.Integration",
    model: IntegrationConfigModel,
    classes: ["integration-config"],
    window: {
      icon: "fa-solid fa-check-to-slot",
    },
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/settings/integration.hbs",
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
      dsnFound: game.modules.get("dice-so-nice")?.active,
      bFound: game.modules.get("babele")?.active,
    });

    context.appId = this.id;

    return context;
  }
}
