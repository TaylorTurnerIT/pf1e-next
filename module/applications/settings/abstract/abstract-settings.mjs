import * as PF1CONST from "../../../const.mjs";
import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * A generic application to render a settings modal.
 *
 * @abstract
 * @template {foundry.abstract.DataModel} Model
 */
export class AbstractSettingsApplication extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  /** @type {Model} */
  get model() {
    return this.options.model;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._onCommitChanges,
      submitOnChange: false,
      closeOnSubmit: true,
    },
    classes: ["pf1", "settings", "standard-form"],
    window: {
      minimizable: false,
      resizable: false,
    },
    actions: {
      resetForm: this._onFormReset,
    },
    position: {
      width: 520,
    },
    sheetConfig: false,
    ownershipConfig: false,
    requiresReload: false,
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    return _loc(this.options.phraseKey + ".Title");
  }

  /**
   * Initialize the configuration for this application. Override the default ID to be unique to this
   * settings app instance and tack on extra class.
   *
   * @override
   * @hidden
   * @param {ApplicationConfiguration} options    The provided configuration options for the Application
   * @returns {ApplicationConfiguration}           The final configuration values for the application
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.id = options.configKey.replace("Config", "").toLowerCase() + "-config";
    options.classes = options.classes || [];
    options.classes.push(options.id);

    return options;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    context.id = this.id;

    if (!this.settings) {
      const settings = game.settings.get(PF1CONST.SYSTEM_ID, this.options.configKey);
      this.settings = new this.model(settings.toObject());
      this.fields = this.settings.fields;
    }

    return context;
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
  async _preparePartContext(partId, context) {
    switch (partId) {
      case "form":
        Object.assign(context, {
          settings: this.settings,
          fields: this.settings.schema.fields,
          model: this.model,
          config: pf1.config,
          const: pf1.const,
        });
        break;
      case "footer":
        context.buttons = [
          { type: "button", label: "SETTINGS.Reset", icon: "fa-solid fa-arrows-rotate", action: "resetForm" },
          { type: "submit", label: "SETTINGS.Save", icon: "fa-solid fa-floppy-disk" },
        ];
        break;
    }

    return context;
  }

  /**
   * The event handler for changes to form input elements
   *
   * @override
   * @hidden
   * @param {ApplicationFormConfiguration} formConfig   The configuration of the form being changed
   * @param {Event} event                               The triggering event
   * @returns {void}
   */
  _onChangeForm(formConfig, event) {
    const { name, type, checked, value } = event.target;
    this.settings.updateSource({ [name]: type === "checkbox" ? checked : value });
    this.render({ parts: ["form"] });
  }

  /**
   * The event handler that is fired when the form is reset to its original values
   *
   * @internal
   * @param {Event} event - The triggering event
   * @returns {Promise<void>}
   */
  static async _onFormReset(event) {
    this.settings = new this.model();

    ui.notifications.info("PF1.Application.Settings.ResetConfirm", { localize: true });

    this.render({ parts: ["form"] });
  }

  /**
   * Update the game settings with the new configuration
   *
   * @internal
   * @this {ActorRestDialog}
   * @param {SubmitEvent} event                                     The originating form submission event
   * @param {HTMLFormElement} form                                  The form element that was submitted
   * @param {FormDataExtended} formData                             Processed data for the submitted form
   * @param {Partial<ActorRestOptions>} formData.object             The form data in object form
   * @returns {Promise<void>}
   */
  static async _onCommitChanges(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    const oldData = pf1.utils.deepClone(game.settings.get(PF1CONST.SYSTEM_ID, this.options.configKey) ?? {});
    await game.settings.set(PF1CONST.SYSTEM_ID, this.options.configKey, formData);
    const newData = pf1.utils.deepClone(game.settings.get(PF1CONST.SYSTEM_ID, this.options.configKey) ?? {});

    if (this.options.requiresReload) {
      const diff = foundry.utils.diffObject(oldData, newData);
      if (!foundry.utils.isEmpty(diff)) {
        foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true });
      }
    }
  }
}
