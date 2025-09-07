import { ActorTraitSelector } from "@app/trait-selector.mjs";

/**
 * A trait selector variant that reads and stores information into an object with boolean values.
 *
 * @property {string} _searchFilter           Current search filter
 * @property {string} _collator               Collator for sorting
 * @property {object} attributes              The currently stored values for this trait selector
 * @property {string[]} attributes.value      Elements from the provided set of choices that have been checked
 */
export class FlagSelector extends ActorTraitSelector {
  static DEFAULT_OPTIONS = {
    form: {
      handler: FlagSelector._updateDocument,
    },
  };

  constructor(options) {
    options.hasCustom = false;
    super(options);

    const valueObject = foundry.utils.getProperty(options.document.toObject(), this.attribute) ?? {};

    for (const [k, v] of Object.entries(valueObject)) {
      if (v) this.attributes.standard.add(k);
    }
  }

  /* -------------------------------------------- */

  /**
   * Update the Actor object with new trait data processed from the form
   *
   * @this {FlagSelector}
   * @private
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
      newValue[o] = this.attributes.standard.has(o);
    }

    const updateData = {
      [this.attribute]: newValue,
    };

    this.document.update(updateData);
    this.close({ force: true });
  }
}
