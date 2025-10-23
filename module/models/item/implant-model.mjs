import { PhysicalItemModel } from "./physical-item-model.mjs";

export class ImplantModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      showInQuickbar: new fields.BooleanField({ ...optional }),
      implant: new fields.NumberField({ min: 0, integer: true, ...optional }), // Implant cost
      install: new fields.NumberField({ min: 0, integer: true, ...optional }), // Install DC
      implanted: new fields.BooleanField({ ...optional }),
      slot: new fields.StringField({ ...optional }),
      ...pf1.models.item.factory.actions(),
      ...pf1.models.item.factory.resource(),
    };

    // Unlike other physical items, implants can not be equipped
    delete schema.equipped;

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.implanted ??= false;

    this.actions ??= [];
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (!source.implant) delete source.implant;
    if (source.install === null) delete source.install;
    if (source.implanted === false) delete source.implanted;
    if (!source.slot) delete source.slot;
  }
}
