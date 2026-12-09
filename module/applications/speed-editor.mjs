const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * An application that renders the movement speed configuration of an item
 *
 * @hideconstructor
 */
export class SpeedEditor extends HandlebarsApplicationMixin(DocumentSheetV2) {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "speed-editor-{id}",
    form: {
      handler: this._onCommitChanges,
      submitOnChange: false,
      closeOnSubmit: false,
    },
    classes: ["pf1", "speed-editor"],
    window: {
      icon: "fa-solid fa-person-walking",
      minimizable: false,
      resizable: false,
      contentClasses: ["standard-form"],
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
      template: "systems/pf1-next/templates/apps/speed-editor.hbs",
    },
  };

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const itemData = this.document.system;
    const speeds = {};

    for (const key of pf1.const.movementKeys) {
      let value = itemData.speeds?.[key];
      if (value > 0) value = pf1.utils.convertDistance(value)[0];
      speeds[key] = value;
    }

    speeds.flyManeuverability = itemData.speeds.flyManeuverability || "average";

    const isMetric = pf1.settings.distance.metric;

    const flyChoices = Object.entries(pf1.config.flyManeuverabilities).map(([key, label]) => ({ value: key, label }));
    if (pf1.config.flyManeuverabilityModifier) {
      const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format;
      const offset = flyChoices.findIndex((v) => v.value === "average");
      for (const [index, choice] of flyChoices.entries()) {
        choice.label = `${choice.label} (${formatter((index - offset) * pf1.config.flyManeuverabilityModifier)})`;
      }
    }

    return {
      id: this.id,
      speeds,
      item: this.document,
      system: itemData,
      unit: isMetric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
      step: isMetric ? 1.5 : 5,
      choices: {
        flyManeuverability: flyChoices,
      },
    };
  }

  /* -------------------------------------------- */

  /**
   * Configure the title of the speed editor window to include document name, and optionally the actors name, if present
   *
   * @override
   * @hidden
   * @type {string}
   */
  get title() {
    const actor = this.document.actor;
    let title = `${_loc("PF1.Movement.Label")}: ${this.document.name}`;
    if (actor) title += ` — ${actor.name}`;
    return title;
  }

  /* -------------------------------------------- */

  /**
   * @override
   * @hidden
   */
  async _preClose(options) {
    await super._preClose(options);

    // Submit on close
    if (this.isEditable) await this.submit();
  }

  /**
   * Save the movement speed data back to the item
   *
   * @internal
   * @this {SpeedEditor}
   * @param {SubmitEvent} event - The originating form submission event
   * @param {HTMLFormElement} form - The form element that was submitted
   * @param {FormDataExtended} formData - Processed data for the submitted form
   * @param {Record<string, number | string>} formData.object - The movement speed configuration
   * @returns {Promise<void>}
   */
  static async _onCommitChanges(event, form, formData) {
    formData = formData.object;

    // Convert data back
    for (const [key, value] of Object.entries(formData)) {
      if (Number.isNumeric(value)) {
        formData[key] = pf1.utils.getStandardDistance(value)[0];
      }
    }

    this.document.update(formData);
  }
}
