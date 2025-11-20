import { PhysicalItemModel } from "./physical-item-model.mjs";

export class AmmunitionModel extends PhysicalItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "arrow" }),
      abundant: new fields.BooleanField({ ...optional }),
      enh: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
      masterwork: new fields.BooleanField({ ...optional }),
      recoverChance: new fields.NumberField({ min: 0, max: 100, nullable: true, ...optional }),
      ...pf1.models.item.factory.material(),
    };

    // Ammo does not have actions or related data
    delete schema.actions;
    delete schema.effectNotes;
    delete schema.attackNotes;
    delete schema.contextNotes;
    delete schema.showInQuickbar;
    delete schema.showInCombat;

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "arrow";
    this.abundant ??= false;
    this.recoverChance ??= null;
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
