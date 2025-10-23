import { PhysicalItemModel } from "./physical-item-model.mjs";

export class LootModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      extraType: new fields.StringField({ ...optional }),
      abundant: new fields.BooleanField({ ...optional }),
      recoverChance: new fields.NumberField({ min: 0, max: 100, nullable: true, ...optional }),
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
    this.recoverChance ??= null;
    this.actions ??= [];
  }

  migrateParentData(source) {
    super.migrateParentData(source);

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
    if (source.recoverChance === 50) delete source.recoverChance;
    if (source.recoverChance === null) delete source.recoverChance;
  }
}
