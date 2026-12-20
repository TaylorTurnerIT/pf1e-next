import * as PF1CONST from "../../../const.mjs";

const { api } = foundry.applications;

/**
 * @hideconstructor
 */
export class ConfigWrapper extends api.HandlebarsApplicationMixin(api.ApplicationV2) {
  static SETTINGS = [];

  static PREFIX = "";

  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "pf1-config", "settings"],
    window: {
      contentClasses: ["standard-form"],
    },
    position: {
      width: 520,
    },
    actions: {
      reset: this._onReset,
    },
    form: {
      handler: this._onSave,
    },
  };

  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/settings/setting-wrapper.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  #SETTINGS = foundry.utils.deepClone(this.constructor.SETTINGS).map((group) => {
    group.label = `${this.constructor.PREFIX}${group.id}`;
    group.entries = group.keys.map((key) => {
      const setting = game.settings.settings.get(`${PF1CONST.SYSTEM_ID}.${key}`);
      if (setting.config === true) console.error(key, "still visible");

      const classes = [];
      if (setting.type.choices || setting.type instanceof foundry.data.fields.BooleanField)
        classes.push("slim");

      return {
        key,
        setting,
        value: game.settings.get(PF1CONST.SYSTEM_ID, key),
        classes: classes.join(" "),
        dataset: {

        },
      };
    });
    return group;
  });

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
      case "form":
        context.groups = this.#SETTINGS;
        break;
      case "footer":
        context.buttons = [
          { type: "reset", label: "SETTINGS.Reset", icon: "fa-solid fa-arrows-rotate", action: "reset" },
          { type: "submit", label: "SETTINGS.Save", icon: "fa-solid fa-floppy-disk" },
        ];
        break;
    }

    return context;
  }

  _onRender(context, options) {
    super._onRender(context, options);

    const world = this.#SETTINGS.some((group) => group.entries.some((setting) => setting.setting.scope === "world"));

    if (world && !game.user.isGM) {
      this._toggleDisabled(true);
    }
  }

  /**
   * @this {UserExperienceConfig}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onReset(event, target) {
    for (const group of this.#SETTINGS) {
      for (const entry of group.entries) {
        entry.value = entry.setting.initial;
      }
    }

    this.render();

    ui.notifications.info("PF1.Application.Settings.ResetConfirm", { localize: true });
  }

  /**
   * @this {UserExperienceConfig}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static _onSave(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    // Disable form
    this._toggleDisabled(true);

    let requiresReload = false;

    // Commit
    for (const [key, value] of Object.entries(formData)) {
      const oldValue = game.settings.get(PF1CONST.SYSTEM_ID, key, value);
      if (oldValue !== value) {
        const setting = game.settings.settings.get(`${PF1CONST.SYSTEM_ID}.${key}`);
        if (setting.requiresReload)
          requiresReload = true;
      }
      game.settings.set(PF1CONST.SYSTEM_ID, key, value);
    }

    this.close();

    if (requiresReload) {
      foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true });
    }
  }

  _toggleDisabled(disabled) {
    // Disable form
    for (const elem of this.form.elements) {
      if (this.window.content.contains(elem))
        elem.disabled = disabled;
    }
  }
}
