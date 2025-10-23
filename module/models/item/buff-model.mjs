import { BaseItemModel } from "./base-item-model.mjs";

export class BuffModel extends BaseItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      active: new fields.BooleanField({ ...optional }),
      level: new fields.NumberField({ integer: true, ...optional }),
      duration: new fields.SchemaField(
        {
          value: new pf1.models.fields.FormulaField(),
          units: new fields.StringField({ ...optional }),
          end: new fields.StringField({ blank: false, ...optional }),
        },
        { ...optional }
      ),
      conditions: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      hideFromToken: new fields.BooleanField({ ...optional }),
      showInQuickbar: new fields.BooleanField({ ...optional }),
      ...pf1.models.item.factory.actions(),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ??= "temp";
    this.active ??= false;
    this.level ??= 0;
    this.hideFromToken ??= false;
    this.conditions ??= new Set();

    this.duration ??= {};
    this.duration.end ??= "turnEnd";

    this.actions ??= [];
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (source.showInQuickbar === false) delete source.showInQuickbar;

    if (source.active === false) delete source.active;
    if (source.level === 0) delete source.level;
    if (source.hideFromToken === false) delete source.hideFromToken;

    if (!source.conditions?.length) delete source.conditions;
  }
}
