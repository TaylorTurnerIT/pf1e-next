const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An application that allows a user to configure an actors senses.
 *
 * @hideconstructor
 */
export class SensesSelector extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    form: {
      handler: this._onSave,
      submitOnChange: false,
      closeOnSubmit: true,
    },
    classes: ["pf1-v2", "senses-selector", "standard-form"],
    window: {
      icon: "fa-solid fa-eye",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 400,
    },
    sheetConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      root: true,
      template: "systems/pf1/templates/apps/senses-selector.hbs",
    },
  };

  /* -------------------------------------------- */

  /**
   * Returns which keys to convert in distance or weight
   *
   * @internal
   * @todo Make this a set, senses don't do different types of units
   */
  static get convertKeys() {
    return {
      lv: "distance",
      dv: "distance",
      ts: "distance",
      bse: "distance",
      bs: "distance",
      sc: "distance",
      tr: "distance",
      ls: "distance",
      ths: "distance",
    };
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @param {object} options
   */
  _canRender(options) {
    // Prevent render on document update
    if (
      options?.renderContext === `update${this.document.documentName}` &&
      options.renderData &&
      // Does not detect -= nor == logic
      !foundry.utils.hasProperty(options.renderData, "system.traits.senses")
    )
      return false;

    return super._canRender(options);
  }

  /**
   * @hidden
   * @override
   */
  async _preparePartContext(partId) {
    const editable = this.isEditable;

    switch (partId) {
      case "form": {
        const actor = this.document;

        const senses = actor.toObject().system.traits?.senses ?? {};
        for (const [key, type] of Object.entries(this.constructor.convertKeys)) {
          const value = senses[key];
          if (type === "distance" && value.value > 0) {
            senses[key].value = pf1.utils.convertDistance(value.value)[0];
          }
        }

        const isMetric = pf1.settings.distance.metric;

        return {
          editable,
          actor: this.actor,
          noSystemVision:
            !pf1.settings.vision ||
            (actor.token?.getFlag("pf1", "customVisionRules") ??
              actor.prototypeToken?.getFlag("pf1", "customVisionRules")) ||
            false,
          senses,
          isMetric,
          gridUnits: isMetric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
        };
      }
    }
  }

  /**
   * @hidden
   * @override
   */
  _onRender(context, options) {
    super._onRender(context, options);

    const html = this.element.querySelector(".window-content");

    html.classList.toggle("locked", this.isEditable !== true);

    // Disable form if not editable
    if (!this.isEditable) {
      for (const el of this.element.querySelectorAll(".window-content :is(input,button)")) {
        el.disabled = true;
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Alias the document property to actor
   *
   * @type {ActorPF}
   */
  get actor() {
    return this.document;
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the vision configuration window to include the Actor name
   *
   * @hidden
   * @override
   * @type {string}
   */
  get title() {
    return `${game.i18n.localize("PF1.Senses")}: ${this.document.name}`;
  }

  /* -------------------------------------------- */

  /**
   * Save the new vision details for the actor.
   *
   * @internal
   * @this {ActorRestDialog}
   * @param {SubmitEvent} event                The originating form submission event
   * @param {HTMLFormElement} form             The form element that was submitted
   * @param {FormDataExtended} formData        Processed data for the submitted form
   * @param {object} formData.object           The parsed form data object
   * @returns {Promise<void>}
   */
  static async _onSave(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);
    const senses = formData.system.traits.senses;

    // Convert data back
    for (const [key, type] of Object.entries(this.constructor.convertKeys)) {
      const value = senses[key];
      if (value.value > 0 && type === "distance") {
        senses[key].value = pf1.utils.getStandardDistance(value.value)[0];
      }
    }

    // Delete undefined or disabled senses
    // But only for linked actor since otherwise you can not override them to be disabled
    if (!this.document.isToken) {
      for (const [key, value] of Object.entries(senses)) {
        if (!value) {
          delete senses[key];
          senses[`-=${key}`] = null;
        }
      }
    }

    this.document.update({ "system.traits.senses": senses });
  }

  /**
   * @override
   * @hidden
   */
  async _preClose(options) {
    await super._preClose(options);

    // Submit on close
    if (this.isEditable) await this.submit();
  }
}
