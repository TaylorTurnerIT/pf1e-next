import { PhysicalItemModel } from "./physical-item-model.mjs";

export class EquipmentModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      slot: new fields.StringField({ ...optional }),
      equipmentSubtype: new fields.StringField({ ...optional }),
      masterwork: new fields.BooleanField({ ...optional }),
      hands: new fields.NumberField({ integer: true, min: 0, ...optional }),
      baseTypes: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      armor: new fields.SchemaField(
        {
          value: new fields.NumberField({ integer: true, min: 0, ...optional }),
          dex: new fields.NumberField({ integer: true, nullable: true, ...optional }),
          acp: new fields.NumberField({ integer: true, min: 0, ...optional }),
          enh: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
          ...pf1.models.item.factory.material(),
        },
        { ...optional }
      ),
      spellFailure: new fields.NumberField({ integer: true, min: 0, max: 100, ...optional }),
      ...pf1.models.item.factory.ammo(),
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

    this.slot ??= "slotless";
    this.subType ??= "armor";
    this.equipmentSubtype ??= "lightArmor";

    this.armor ??= {};

    this.actions ??= [];
  }

  static migrateData(source) {
    super.migrateData(source);

    if (source.armor) {
      const oldType = source.armor.type;
      if (oldType && !source.subType) {
        switch (oldType) {
          case "clothing":
            source.subType = "clothing";
            delete source.equipmentSubtype;
            break;
          case "shield":
            source.subType = "shield";
            source.equipmentSubtype ??= "lightShield";
            break;
          case "misc":
            source.subType = "wondrous";
            source.slot ??= "slotless";
            delete source.equipmentSubtype;
            break;
          case "light":
          case "medium":
          case "heavy":
            source.subType = "armor";
            source.equipmentSubtype ??= `${oldType}Armor`;
            break;
        }
      }

      // Convert nested categories into primary categories
      if (source.subType === "misc") {
        switch (source.equipmentSubtype) {
          case "other":
          case "clothing":
          case "wondrous":
            source.subType = source.equipmentSubtype;
            delete source.equipmentSubtype;
            break;
        }
      }

      // Convert string armor max dex to number.
      // @since v10
      let maxDex = source.armor.dex;
      if (maxDex === null || maxDex === undefined || typeof maxDex === "number") {
        // Do nothing
      } else if (typeof maxDex === "string") {
        // Convert string to number
        maxDex = parseInt(maxDex);
        if (Number.isInteger(maxDex)) {
          source.armor.dex = maxDex;
        }
        // Assume corrupt value otherwise
        else {
          delete source.armor.dex;
        }
      }

      // Fix negative ACP
      // @since v11.4
      if (source.armor.acp < 0) {
        source.armor.acp = Math.floor(Math.abs(source.armor.acp));
      }
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (source.showInQuickbar === false) delete source.showInQuickbar;

    if (source.armor) {
      if (foundry.utils.isEmpty(source.armor)) delete source.armor;
    }
  }
}
