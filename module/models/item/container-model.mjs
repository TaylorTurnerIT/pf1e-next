import { PhysicalItemModel } from "./physical-item-model.mjs";

export class ContainerModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      // Contained items
      // This is not correct definition but there's no point in wasting effort for it
      // https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/issues/3079
      items: new fields.ObjectField({ ...optional }),
      weight: new fields.SchemaField(
        {
          value: new fields.NumberField({ min: 0, ...optional }),
          reduction: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, ...optional }),
              percent: new fields.NumberField({ min: 0, ...optional }),
            },
            { ...optional }
          ),
          max: new fields.NumberField({ min: 0, nullable: true, ...optional }),
        },
        { ...optional }
      ),
      currency: new fields.TypedObjectField(
        new fields.NumberField({ integer: true, min: 0 }),
        {
          ...optional,
        },
        {
          validateKey: (key) => {
            if (!/^[a-z]{2,}$/i.test(key)) {
              throw new Error("Currency ID must be latin a-z only");
            }
          },
        }
      ),
    };

    // Containers do not have actions or related data
    delete schema.actions;
    delete schema.effectNotes;
    delete schema.attackNotes;
    delete schema.showInQuickbar;
    delete schema.showInCombat;

    delete schema.subType; // Containers lack subtypes unlike most other items

    return schema;
  }

  static migrateData(source) {
    source = super.migrateData(source);

    // .weightReduction to .weight.reduction.percent
    if (source.weightReduction !== undefined) {
      source.weight ??= {};
      source.weight.reduction ??= {};
      source.weight.reduction.percent ??= source.weightReduction;
    }

    // .basePrice was merged into .price with PF1 v9
    if (source.basePrice !== undefined) {
      source.price ??= source.basePrice;
      source.unidentified ??= {};
      source.unidentified.price ??= source.unidentified?.basePrice;
    }

    return source;
  }

  static migrateParentData(source) {
    if (!source.type || !source._id || !source.system) return;

    if (source.system.inventoryItems?.length) {
      source.flags ??= {};
      source.flags.pf1 ??= {};
      source.flags.pf1.pendingMigration = {
        inventoryItems: source.system.inventoryItems,
      };
    }
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.weight.value ??= 0;
    this.weight.max ??= null;
    this.weight.reduction ??= {};
    this.weight.reduction.value ??= 0;
    this.weight.reduction.percent ??= 0;

    this.items ??= {};

    this.currency ??= {};
  }

  /** @inheritDoc */
  static pruneData(source) {
    // Early weight pruning to benefit from physical item pruning of the same
    if (source.weight) {
      if (!source.weight.max) delete source.weight.max;
      if (source.weight.reduction) {
        if (!source.weight.reduction.percent) delete source.weight.reduction.percent;
        if (!source.weight.reduction.value) delete source.weight.reduction.value;
        if (foundry.utils.isEmpty(source.weight.reduction)) delete source.weight.reduction;
      }
    }

    if (source.currency) {
      for (const [type, value] of Object.entries(source.currency)) {
        if (!value) delete source.currency[type];
      }
      if (foundry.utils.isEmpty(source.currency)) delete source.currency;
    }

    if (foundry.utils.isEmpty(source.items)) delete source.items;

    super.pruneData(source);
  }
}
