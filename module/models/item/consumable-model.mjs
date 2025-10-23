import { PhysicalItemModel } from "./physical-item-model.mjs";

export class ConsumableModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      showInQuickbar: new fields.BooleanField({ ...optional }),
      ...pf1.models.item.factory.actions(),
      ...pf1.models.item.factory.resource(),
    };

    schema.uses.fields.pricePerUse = new fields.NumberField({ ...optional, min: 0 });

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "potion";
    this.actions ??= [];
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.uses) {
      if (!source.uses.pricePerUse) delete source.uses.pricePerUse;
    }

    if (source.showInQuickbar === false) delete source.showInQuickbar;

    super.pruneData(source);
  }
}
