/**
 * Base Modification
 *
 * @internal
 * @hideconstructor
 */
export class BaseModification extends foundry.abstract.DataModel {
  /**
   * Metadata
   *
   * @internal
   */
  static metadata = Object.freeze({
    /**
     * Does this modification require the item to be identified
     */
    identify: false,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      type: new fields.StringField({ blank: false, required: true, label: "PF1.Type" }),
      name: new fields.StringField({ blank: false, required: true, label: "PF1.Name" }),
      description: new fields.HTMLField({ label: "PF1.Description" }),
      price: new fields.SchemaField({
        value: new fields.NumberField({ required: false, initial: undefined }),
        unit: new fields.StringField({ initial: () => pf1.config.currency.standard }),
      }),
    };
  }

  /**
   * Label
   *
   * @type {string}
   */
  get typeLabel() {
    return `PF1.Modification.Types.${this.type}.Label`;
  }

  /**
   * Labels
   *
   * @returns {object}
   */
  getLabels() {
    const labels = {
      type: this.typeLabel,
      price: pf1.utils.currency.format({ [this.price.unit]: this.price.value }),
      tags: [],
    };

    if (this.price.value) {
      labels.tags.push({
        id: "price",
        value: labels.price,
      });
    }

    return labels;
  }
}
