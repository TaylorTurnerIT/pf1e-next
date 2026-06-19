import { BaseModification } from "./abstract/base-modification.mjs";

/**
 * Magical Quality modification
 *
 * @category Item Modification
 * @hideconstructor
 */
export class MagicQuality extends BaseModification {
  static metadata = Object.freeze({
    ...super.metadata,
    type: "magic",
    identify: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    const schema = super.defineSchema();

    schema.price.extendFields({
      enh: new fields.NumberField({ integer: true, min: 0, label: "PF1.Enhancement.Label" }),
    });

    return schema;
  }

  /** @inheritDoc */
  getLabels() {
    const labels = super.getLabels();

    if (this.price.enh) {
      labels.tags.unshift({
        id: "price.enh",
        label: "PF1.Enhancement.Label",
        value: new Intl.NumberFormat(game.i18n.lang, { signDisplay: "always" }).format(this.price.enh),
      });
    }

    return labels;
  }
}
