import { ActionItemModel } from "./action-item-model.mjs";

export class PhysicalItemModel extends ActionItemModel {
  static defineSchema(initialData) {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(initialData),
      // Durability
      hp: new fields.SchemaField(
        {
          base: new fields.NumberField({ integer: true, min: 0, ...optional }),
        },
        { ...optional }
      ),
      broken: new fields.BooleanField({ ...optional }),
      hardness: new fields.NumberField({ integer: true, min: 0, ...optional }),
      //  Physical qualities
      quantity: new fields.NumberField({ integer: true, min: 0, initial: undefined, required: false }),
      weight: new fields.SchemaField(
        {
          value: new fields.NumberField({ min: 0 }, { ...optional }),
        },
        { ...optional }
      ),
      price: new fields.NumberField({ min: 0, ...optional }),
      size: new fields.StringField({ blank: false, ...optional }),
      resizing: new fields.BooleanField({ ...optional }),
      // Status
      equipped: new fields.BooleanField({ ...optional }),
      carried: new fields.BooleanField({ ...optional }),
      // Magical, supernatural & technological qualities
      timeworn: new fields.BooleanField({ ...optional }),
      artifact: new fields.BooleanField({ ...optional }),
      cursed: new fields.BooleanField({ ...optional }),
      identified: new fields.BooleanField({ ...optional }),
      unidentified: new fields.SchemaField(
        {
          price: new fields.NumberField({ min: 0, ...optional }),
          name: new fields.StringField({ ...optional }),
        },
        { ...optional }
      ),
      cl: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
      aura: new fields.SchemaField(
        {
          custom: new fields.BooleanField({ ...optional }),
          school: new fields.StringField({ ...optional }),
        },
        { ...optional }
      ),
    };

    schema.description.fields.unidentified = new fields.HTMLField({ ...optional });

    return schema;
  }

  /** @override */
  static migrateData(source) {
    source = super.migrateData(source);

    // Since 2024-10-30
    if (source.hp) {
      if (source.hp.max > 0) {
        // Max to derived
        source.hp.base ??= source.hp.max;
        // Health to offset
        if (source.hp.value) {
          source.hp.offset ??= source.hp.value - source.hp.max;
        }
      }
    }

    // Migrate .weight number to .weight.value
    const baseWeight = source.baseWeight,
      weight = source.weight;
    if (weight !== undefined) {
      if (Number.isFinite(weight)) {
        source.weight = {};
        source.weight.value = weight;
      } else if (weight == null || typeof weight !== "object") {
        // Convert any other values to just 0 weight, e.g. null
        source.weight = {};
        source.weight.value = 0;
      }
    }

    // If baseWeight exists and looks reasonable, use it for base weight instead
    // .baseWeight was briefly introduced in 0.81
    if (baseWeight !== undefined) {
      if (Number.isFinite(baseWeight) && baseWeight > 0) {
        source.weight ??= {};
        source.weight.value ??= baseWeight;
      }
    }

    if (source.material) {
      const addon = source.material.addon;
      // Convert record to array
      if (addon && !Array.isArray(source.material.addon)) {
        source.material.addon = Object.entries(addon)
          .filter(([_, chosen]) => chosen)
          .map(([key]) => key);
      }
    }

    if (source.hp) {
      // Fix invalid data type
      if (typeof source.hp.max === "string") source.hp.max = parseInt(source.hp.max);
      if (typeof source.hp.value === "string") source.hp.value = parseInt(source.hp.value);
    }

    return source;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.quantity ??= 1; // TODO: Set actual initial value to 1

    this.size ??= "med";
    this.resizing ??= false;

    this.timeworn ??= false;
    this.artifact ??= false;
    this.cursed ??= false;
    this.identified ??= true;

    this.equipped ??= true;
    this.carried ??= true;

    this.unidentified ??= {};

    this.cl ??= null;
    this.aura ??= {};
    this.aura.custom ??= false;

    this.weight ??= {};
    this.weight.value ??= 0;

    this.hp ??= {};
    this.hp.base ??= 0;
    this.hp.max ??= this.hp.base;
    this.hp.value ??= this.hp.max;

    this.description.unidentified ??= "";

    this.broken ??= false;
    this.hardness ??= 0;
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (source.quantity === 1) delete source.quantity;

    if (!source.price) delete source.price;

    if (source.aura) {
      if (!source.aura.custom) delete source.aura.custom;
      if (!source.aura.school) delete source.aura.school;
      if (foundry.utils.isEmpty(source.aura)) delete source.aura;
    }

    if (!source.artifact) delete source.artifact;
    if (!source.timeworn) delete source.timeworn;
    if (!source.cursed) delete source.cursed;
    if (!source.broken) delete source.broken;

    if (source.equipped) delete source.equipped;
    if (source.carried) delete source.carried;

    if (source.identified) delete source.identified;
    if (!source.size || source.size === "med") delete source.size;
    if (!source.resizing) delete source.resizing;
    if (!source.hardness) delete source.hardness;

    if (!source.cl) delete source.cl;

    if (source.description) {
      if (!source.description.instructions) delete source.description.instructions;
      if (!source.description.unidentified) delete source.description.unidentified;
    }

    if (source.unidentified) {
      if (!source.unidentified.name) delete source.unidentified.name;
      if (!source.unidentified.price) delete source.unidentified.price;
      if (foundry.utils.isEmpty(source.unidentified)) delete source.unidentified;
    }

    if (source.hp) {
      if (foundry.utils.isEmpty(source.hp)) delete source.hp;
    }

    if (source.weight) {
      if (!source.weight.value) delete source.weight.value;

      if (foundry.utils.isEmpty(source.weight)) delete source.weight;
    }
  }
}
