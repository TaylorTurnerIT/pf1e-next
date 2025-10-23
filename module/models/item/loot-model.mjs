import { PhysicalItemModel } from "./physical-item-model.mjs";

export class LootModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      extraType: new fields.StringField({ ...optional }),
      abundant: new fields.BooleanField({ ...optional }),
      ...pf1.models.item.factory.actions(),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "misc";
    this.abundant ??= false;
    this.actions ??= [];
  }

  migrateParentData(source) {
    const abundant = source.flags?.pf1?.abundant;
    if (abundant !== undefined) {
      source.system ??= {};
      source.system.abundant ??= abundant;
      source.flags.pf1.abundant = undefined;
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (!source.abundant) delete source.abundant;
    if (!source.extraType) delete source.extraType;
  }
}
