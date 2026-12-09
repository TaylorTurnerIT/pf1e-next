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
    classes: ["pf1", "senses-selector", "standard-form"],
    window: {
      icon: "fa-solid fa-eye",
      minimizable: false,
      resizable: false,
    },
    position: {
      width: 400,
    },
    sheetConfig: false,
    ownershipConfig: false,
  };

  /** @hidden */
  static PARTS = {
    form: {
      root: true,
      template: "systems/pf1-next/templates/apps/senses-selector.hbs",
    },
  };

  /* -------------------------------------------- */

  /**
   * Keys to convert
   *
   * @internal
   */
  static CONVERT_KEYS = new Set(["lv", "dv", "ts", "bse", "bs", "sc", "tr", "ls", "ths"]);

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   * @param {object} options
   */
  _canRender(options) {
    // Prevent render on document update
    if (
      options?.renderContext === `update${this.document.documentName}`
      && options.renderData
      // Does not detect -= nor == logic
      && !foundry.utils.hasProperty(options.renderData, "system.traits.senses")
    )
      return false;

    return super._canRender(options);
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
  async _preparePartContext(partId) {
    const editable = this.isEditable;

    switch (partId) {
      case "form": {
        const actor = this.document;

        const senses = actor.toObject().system.traits?.senses ?? {};
        for (const key of this.constructor.CONVERT_KEYS) {
          const sense = senses[key];
          if (sense && sense.value > 0) {
            sense.value = pf1.utils.convertDistance(sense.value)[0];
          }
        }

        const isMetric = pf1.settings.distance.metric;

        return {
          editable,
          actor: this.actor,
          noSystemVision:
            !pf1.settings.vision
            || (actor.token?.getFlag("pf1-next", "customVisionRules")
              ?? actor.prototypeToken?.getFlag("pf1-next", "customVisionRules"))
            || false,
          senses,
          isMetric,
          unit: isMetric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
        };
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    const html = this.window.content;

    html.classList.toggle("locked", this.isEditable !== true);

    // Disable form if not editable
    if (!this.isEditable) {
      for (const el of this.window.content.querySelectorAll(":is(input,button)")) {
        el.disabled = true;
      }
    }
  }

  /* -------------------------------------------- */

  /**
   * Alias the document property to actor
   *
   * @type {pf1.documents.ActorPF}
   */
  get actor() {
    return this.document;
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the vision configuration window to include the Actor name
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    return `${_loc("PF1.Senses")}: ${this.document.name}`;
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
    for (const key of this.constructor.CONVERT_KEYS) {
      const sense = senses[key];
      if (sense && sense.value > 0) {
        senses[key].value = pf1.utils.getStandardDistance(sense.value)[0];
      }
    }

    // Delete undefined or disabled senses
    // But only for linked actor since otherwise you can not override them to be disabled
    if (!this.document.isToken) {
      for (const [key, value] of Object.entries(senses)) {
        if (!value) senses[key] = _del;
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
