import { PhysicalItemModel } from "./physical-item-model.mjs";

export class EquipmentModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "armor" }),
      slot: new fields.StringField({ initial: "slotless" }),
      equipmentSubtype: new fields.StringField({ initial: "lightArmor" }),
      masterwork: new fields.BooleanField({ ...optional }),
      proficient: new fields.BooleanField({ ...optional }), // Forced proficiency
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
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.slot ??= "slotless";
    this.subType ??= "armor";
    this.equipmentSubtype ??= "lightArmor";

    this.armor ??= {};

    this.armor.material ??= {};
    this.armor.material.normal ??= {};
    this.armor.material.normal.custom ??= false;
    this.armor.material.addon ??= new Set();
  }

  static migrateData(source) {
    source = super.migrateData(source);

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

    return source;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;

    if (source.masterwork === false) delete source.masterwork;
    if (source.proficient === false) delete source.proficient;

    if (!source.spellFailure) delete source.spellFailure;

    if (source.armor) {
      if (!source.armor.value) delete source.armor.value;
      if (source.armor.dex === null) delete source.armor.dex;
      if (!source.armor.acp) delete source.armor.acp;
      if (!source.armor.enh) delete source.armor.enh;

      // Material
      if (source.armor.material) {
        if (source.armor.material.base) {
          if (source.armor.material.base.custom !== true) delete source.armor.material.base.custom;
          if (!source.armor.material.base.value) delete source.armor.material.base.value;
        }
        if (foundry.utils.isEmpty(source.armor.material.base)) delete source.armor.material.base;

        if (source.armor.material.normal) {
          if (source.armor.material.normal.custom !== true) delete source.armor.material.normal.custom;
          if (!source.armor.material.normal.value) delete source.armor.material.normal.value;
        }
        if (foundry.utils.isEmpty(source.armor.material.normal)) delete source.armor.material.normal;
        if (foundry.utils.isEmpty(source.armor.material)) delete source.armor.material;
      }

      if (foundry.utils.isEmpty(source.armor)) delete source.armor;
    }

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
