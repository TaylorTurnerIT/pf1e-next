import { ActionItemModel } from "./action-item-model.mjs";

export class AttackModel extends ActionItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      weapon: new fields.SchemaField(
        {
          category: new fields.StringField({ ...optional }),
          type: new fields.StringField({ ...optional }),
        },
        { ...optional }
      ),
      proficient: new fields.BooleanField({ ...optional }), // Forced proficiency
      masterwork: new fields.BooleanField({ ...optional }),
      enh: new fields.NumberField({ integer: true, nullable: true, min: 0, ...optional }),
      held: new fields.StringField({ ...optional }),
      broken: new fields.BooleanField({ ...optional }),
      baseTypes: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      weaponGroups: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      properties: new fields.TypeDataField(new fields.BooleanField(), { ...optional }),
      class: new fields.StringField({ ...optional }), // Associated class
      ...pf1.models.item.factory.material(),
      ...pf1.models.item.factory.ammo(),
      ...pf1.models.item.factory.resource(),
    };

    delete schema.tag; // No tag for attacks

    delete schema.showInCombat; // Attacks always show in combat tab

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.proficient ??= false;
    this.broken ??= false;
    this.held ??= "1h";
    this.masterworkq ??= false;
    this.enh ??= null;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.proficient === false) delete source.proficient;
    if (source.broken === false) delete source.broken;
    if (source.masterwork === false) delete source.masterwork;
    if (!source.enh) delete source.enh;
    if (source.held === "1h") delete source.held;

    if (source.weapon) {
      if (!source.weapon.category) delete source.weapon.category;
      if (!source.weapon.type) delete source.weapon.type;
    }
    if (foundry.utils.isEmpty(source.weapon)) delete source.weapon;

    if (!source.baseTypes?.length) delete source.baseTypes;
    if (!source.weaponGroups?.length) delete source.weaponGroups;

    if (source.properties) {
      for (const [key, value] of Object.entries(source.properties)) {
        if (value !== true) delete source.properties[key];
      }
    }

    if (!source.class) delete source.class;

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
