const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

// Add Vision Sharing sheet to ActorDirectory context options
function addVisionSharingContextMenu(html, entries) {
  entries.push({
    label: "PF1.Application.VisionSharing.Label",
    icon: '<i class="fa-solid fa-eye"></i>',
    visible: () => game.user.isGM,
    onClick: (event, li) => {
      const actorId = li.dataset.entryId;
      game.actors.get(actorId).visionSharingSheet.render(true, {
        position: {
          // Positioning copied from Foundry's ownership dialog
          top: Math.min(li.offsetTop, innerHeight - 370),
          left: innerWidth - 720,
        },
      });
    },
  });
}

Hooks.on("getActorContextOptions", addVisionSharingContextMenu);

/**
 * Vision Sharing Configuration App
 *
 * @hideconstructor
 */
export class VisionSharingSheet extends HandlebarsApplicationMixin(DocumentSheetV2) {
  static PRELOAD = false;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["pf1", "vision-sharing", "standard-form"],
    window: {
      minimizable: false,
    },
    position: {
      width: 400,
      height: "auto",
    },
    form: {
      handler: this._onSubmit,
      closeOnSubmit: true,
      submitOnChange: false,
    },
    actions: {
      reset: this._onReset,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      template: "systems/pf1-next/templates/apps/vision-sharing.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  get title() {
    let title = _loc("PF1.Application.VisionSharing.Label") + `: ${this.actor.name}`;
    if (this.actor.token) title += "[" + _loc("DOCUMENT.Token") + "]";
    return title;
  }

  /**
   * @internal
   * @param {string | boolean} v
   * @returns {boolean | void}
   */
  _getUniformValue(v) {
    if (v === "true" || v === "yes" || v === true) return true;
    if (v === "false" || v === "no" || v === false) return false;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const config = this._config ?? this.actor.getFlag("pf1-next", "visionSharing");
    this._config = undefined;

    const users = {};
    for (const user of game.users.players) {
      users[user.id] = {
        user,
        level: String(this._getUniformValue(config?.users?.[user.id]?.level ?? config?.users?.[user.id] ?? "")),
      };
    }

    const context = {
      fields: {
        default: new foundry.data.fields.StringField({
          choices: { true: "PF1.Yes", false: "PF1.No" },
          label: "PF1.Default",
        }),
        toggle: new foundry.data.fields.StringField({
          choices: { true: "PF1.Yes", false: "PF1.No" },
        }),
      },
      default: this._getUniformValue(config?.default) ?? false,
      users,
    };

    // Footer buttons
    context.buttons = [
      { type: "reset", label: "SETTINGS.Reset", icon: "fa-solid fa-arrow-rotate-left", action: "reset" },
      { type: "submit", label: "SETTINGS.Save", icon: "fa-solid fa-floppy-disk" },
    ];

    return context;
  }

  /** @type {pf1.documents.ActorPF} */
  get actor() {
    return this.document;
  }

  /**
   * @this {VisionSharingSheet}
   * @param {Event} event
   * @param {HTMLFormElement} form
   * @param {FormDataExtended} formData
   */
  static async _onSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    formData.users ??= {};

    // Clear users that are using default
    for (const [userId, value] of Object.entries(formData.users)) {
      const enabled = this._getUniformValue(value);
      if (enabled) formData.users[userId] = true;
      else {
        formData.users[userId] = _del;
      }
    }

    formData.default = this._getUniformValue(formData.default);

    // Remove old users that no longer exist
    const oldUsers = this.actor.getFlag("pf1-next", "visionSharing")?.users ?? {};
    for (const userId of Object.keys(oldUsers)) {
      if (!game.users.get(userId)) {
        formData.users[userId] = _del;
      }
    }

    // Delete users object entirely if it doesn't exist
    const userUpdateValues = Object.values(formData.users);
    if (userUpdateValues.every((v) => v instanceof foundry.data.operators.ForcedDeletion)) {
      formData.users = _del;
    }

    // Save if either default is true or have any user overrides
    if (formData.default || formData.users) {
      await this.actor.setFlag("pf1-next", "visionSharing", formData);
      console.debug("PF1 | Vision Sharing saved for", this.actor.name);
    }
    // Otherwise clear the saved data
    else {
      await this.actor.unsetFlag("pf1-next", "visionSharing");
      console.debug("PF1 | Vision Sharing reset for", this.actor.name);
    }
  }

  /**
   * @this {VisionSharingSheet}
   * @param {PointerEvent} _event - Triggering event
   * @param {HTMLElement} _html - Button
   */
  static async _onReset(_event, _html) {
    // Record config replacement
    this._config = {
      default: false,
      users: {},
    };

    this.render();
  }
}
