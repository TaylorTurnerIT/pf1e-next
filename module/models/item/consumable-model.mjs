import { PhysicalItemModel } from "./physical-item-model.mjs";

export class ConsumableModel extends PhysicalItemModel {
  static metadata = Object.freeze({
    ...super.metadata,
    type: "consumable",
    label: "CONFIG.Item.typeLabels.consumable",
  });

  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      ...pf1.models.item.factory.resource(),
    };

    schema.uses.fields.pricePerUse = new fields.NumberField({ ...optional, min: 0 });

    return schema;
  }

  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.consumable.${subType}.Single`;
    return null;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "potion";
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
      } else if (source.uses.source) {
        // Nothing
      } else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  /**
   * @inheritDoc
   */
  adjustContained() {
    super.adjustContained();

    this.carried = true;
  }
}
