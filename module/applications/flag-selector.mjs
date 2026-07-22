import { TraitSelector } from "@app/trait-selector.mjs";

/**
 * A trait selector variant that reads and stores information into an object with boolean values.
 *
 * @deprecated - No replacement. To be removed with PF1 vNEXT+1.
 * @category Deprecated
 */
export class FlagSelector extends TraitSelector {
  /** @hidden */
  static DEFAULT_OPTIONS = {
    form: {
      handler: this._updateDocument,
    },
  };

  constructor(options) {
    super(options);

    foundry.utils.logCompatibilityWarning("pf1.applications.FlagSelector is deprecated with no replacement.", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    const valueObject = foundry.utils.getProperty(options.document.toObject(), this.path) ?? {};

    for (const [k, v] of Object.entries(valueObject)) {
      if (v) this._trait.standard.add(k);
    }
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.hasCustom = false;

    return options;
  }

  /* -------------------------------------------- */

  /**
   * Update the Actor object with new trait data processed from the form
   *
   * @private
   * @this {FlagSelector}
   * @param {SubmitEvent} event                   The originating form submission event
   * @param {HTMLFormElement} form                The form element that was submitted
   * @param {FormDataExtended} formData           Processed data for the submitted form
   * @returns {Promise<void>}
   */
  static async _updateDocument(event, form, formData) {
    // Unregister this app from doc to avoid re-renders
    delete this.document.apps[this.appId];

    const options = Object.keys(this.options.choices);
    const newValue = {};
    for (const o of options) {
      newValue[o] = this._trait.standard.has(o);
    }

    const updateData = {
      [this.path]: newValue,
    };

    this.document.update(updateData);
    this.close({ force: true });
  }
}
