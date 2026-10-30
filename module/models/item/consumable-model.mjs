import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * Consumable item data model
 *
 * For potions, wands, scrolls, drugs, etc.
 *
 * @hideconstructor
 */
export class ConsumableModel extends PhysicalItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "consumable",
    label: "CONFIG.Item.typeLabels.consumable",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "potion", changes: false }),
      spellType: new fields.StringField(),
      ...pf1.models.item.factory.resource(),
    };

    schema.uses.extendFields({
      pricePerUse: new fields.NumberField({ ...optional, min: 0 }),
    });

    return schema;
  }

  /** @inheritDoc */
  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.consumable.${subType}.one`;
    return null;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.uses) {
      if (!source.uses.pricePerUse) delete source.uses.pricePerUse;
    }

    if (source.showInQuickbar === false) delete source.showInQuickbar;

    if (source.uses) {
      if (source.uses.per) {
        // Nothing
      }
      else if (source.uses.source) {
        // Nothing
      }
      else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    labels.subType = pf1.config.consumableTypes[this.subType];

    if (pf1.const.spellLikeConsumables.has(this.subType)) {
      labels.kind = pf1.config.spellcasting.kind[this.spellType]?.label;
    }
  }
}
