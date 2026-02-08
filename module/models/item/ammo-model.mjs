import { PhysicalItemModel } from "./physical-item-model.mjs";

/**
 * @hideconstructor
 */
export class AmmoModel extends PhysicalItemModel {
  /**
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "ammo",
    label: "CONFIG.Item.typeLabels.ammo",
  });

  /**
   * @hidden
   * @override
   */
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

    // Ammo does not have charges
    delete schema.uses;

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "arrow";
    this.abundant ??= false;
    this.masterwork ??= false;
    this.recoverChance ??= null;
    this.enh ??= null;
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (!source.abundant) delete source.abundant;
    if (source.recoverChance === 50) delete source.recoverChance;
    if (source.recoverChance === null) delete source.recoverChance;
  }

  // SYSTEM GETTER OVERRIDES

  /**
   * Make ammo count inherently as single use.
   *
   * @inheritDoc
   */
  get isSingleUse() {
    return true;
  }

  /** @inheritDoc */
  get defaultSchool() {
    return "evo";
  }

  /** @inheritDoc */
  get effectiveCL() {
    return this.cl ?? this.enh * 3;
  }
}
