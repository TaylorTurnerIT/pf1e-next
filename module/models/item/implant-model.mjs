import { PhysicalItemModel } from "./physical-item-model.mjs";

export class ImplantModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      implant: new fields.NumberField({ min: 0, integer: true, ...optional }), // Implant cost
      install: new fields.NumberField({ min: 0, integer: true, ...optional }), // Install DC
      implanted: new fields.BooleanField({ ...optional }),
      slot: new fields.StringField({ ...optional }),
      ...pf1.models.item.factory.resource(),
    };

    // Unlike other physical items, implants can not be equipped
    delete schema.equipped;

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "cybertech";

    this.implanted ??= false;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (!source.implant) delete source.implant;
    if (source.install === null) delete source.install;
    if (source.implanted === false) delete source.implanted;
    if (!source.slot) delete source.slot;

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
