import { PhysicalItemModel } from "./physical-item-model.mjs";

export class WeaponModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      weaponSubtype: new fields.StringField({ ...optional }),
      proficient: new fields.BooleanField({ ...optional }), // Forced proficiency
      masterwork: new fields.BooleanField({ ...optional }),
      enh: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
      held: new fields.StringField({ ...optional }),
      hands: new fields.NumberField({ integer: true, min: 0, ...optional }),
      baseTypes: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      weaponGroups: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      properties: new fields.TypeDataField(new fields.BooleanField(), { ...optional }),
      ...pf1.models.item.factory.material(),
      ...pf1.models.item.factory.ammo(),
      showInQuickbar: new fields.BooleanField({ ...optional }),
      showInCombat: new fields.BooleanField({ ...optional }),
      ...pf1.models.item.factory.actions(),
      ...pf1.models.item.factory.resource(),
    };

    schema.uses.fields.pricePerUse = new fields.NumberField({ ...optional, min: 0 });

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "simple";
    this.weaponSubtype ??= "light";
    this.hands ??= 1;
    this.held ??= "1h";

    this.actions ??= [];
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (source.showInCombat === false) delete source.showInCombat;

    if (!source.enh) delete source.enh;

    if (!source.held) delete source.held;
    else if (source.held === "1h") delete source.held;

    if (source.hands === 1) delete source.hands;

    if (!source.baseTypes?.length) delete source.baseTypes;
    if (!source.weaponGroups?.length) delete source.weaponGroups;

    if (source.properties) {
      for (const [key, value] of Object.entries(source.properties)) {
        if (value !== true) delete source.properties[key];
      }
    }
  }

  static migrateData(source) {
    super.migrateData(source);

    if (source.proficient === false) delete source.proficient;

    // Convert old weaponData
    if (source.weaponData) {
      if (source.weaponData.size) {
        source.size ??= source.weaponData.size;
      }
      if (source.weaponData.isMelee === false) {
        source.weaponSubtype = "ranged";
      }
    }

    if (source.weaponType) {
      const type = source.weaponType;
      switch (type) {
        case "misc":
          source.subType ??= "misc";
          source.weaponSubtype ??= "other";
          break;
        case "splash":
          source.subType ??= "misc";
          source.weaponSubtype ??= "splash";
          break;
        case "improv":
          source.subType ??= "misc";
          source.weaponSubtype ??= "other";
          source.properties ??= {};
          source.properties.imp = true;
          break;
      }

      if (source.properties) {
        // Change light property
        if (source.properties.lgt) {
          source.weaponSubtype ??= "light";
        }
        // Change two-handed property
        if (source.properties.two) {
          source.weaponSubtype ??= "2h";
        }
      }
    }
  }
}
