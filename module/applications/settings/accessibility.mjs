import * as PF1CONST from "../../const.mjs";

const { api } = foundry.applications;

export class AccessibilitySettings extends api.HandlebarsApplicationMixin(api.ApplicationV2) {
  static SETTINGS = [
    {
      id: "???",
      keys: [
      ],
    },
  ];

  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "pf1-user-accessibility-config",
    classes: ["pf1", "settings", "accessibility-config"],
    window: {
      icon: "fa-solid fa-hands-asl-interpreting",
      title: "PF1.Application.Settings.UX.Title",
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
      template: "systems/pf1-next/templates/settings/accessibility.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  #SETTINGS = foundry.utils.deepClone(this.constructor.SETTINGS).map((group) => {
    group.label = `PF1.Application.Settings.Accessibility.Groups.${group.id}`;
    group.entries = group.keys.map((key) => {
      const setting = game.settings.settings.get(`${PF1CONST.SYSTEM_ID}.${key}`);
      if (setting.config === true) console.error(key, "is visible");
      return {
        key,
        setting,
        value: game.settings.get(PF1CONST.SYSTEM_ID, key),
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

  /**
   * @this {UXSettings}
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
    ui.notifications.warn("SAVE TO CONFIRM RESET");
  }

  /**
   * @this {UXSettings}
   * @param {SubmitEvent} event
   * @param {HTMLFormElement} form
   * @param {foundry.applications.ux.FormDataExtended} formData
   */
  static _onSave(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    // Disable form
    for (const elem of this.form.elements) {
      elem.disabled = true;
    }

    // Commit
    for (const [key, value] of Object.entries(formData)) {
      game.settings.set(PF1CONST.SYSTEM_ID, key, value);
    }

    this.close();
  }
}
