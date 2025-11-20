import { PhysicalItemModel } from "./physical-item-model.mjs";

export class LootModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "misc" }),
      extraType: new fields.StringField({ ...optional }),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "misc";
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source.extraType) delete source.extraType;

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
}
