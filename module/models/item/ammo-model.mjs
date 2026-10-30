import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * Ammunition item data model
 *
 * @hideconstructor
 */
export class AmmoModel extends PhysicalItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "ammo",
    label: "CONFIG.Item.typeLabels.ammo",
    passive: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "arrow", action: false, changes: false }),
      abundant: new fields.BooleanField({ ...optional }),
      enh: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
      masterwork: new fields.BooleanField({ ...optional }),
      recoverChance: new fields.NumberField({ min: 0, max: 100, nullable: true, ...optional }),
      ...pf1.models.item.factory.material(),
      mods: new fields.TypedObjectField(
        new fields.TypedSchemaField({
          basic: pf1.models.item.modifications.BasicModification,
          magic: pf1.models.item.modifications.MagicQuality,
        }),
      ),

    };

    // Ammo does not have charges
    delete schema.uses;

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.abundant ??= false;
    this.recoverChance ??= null;
    this.enh ??= null;
    this.masterwork ??= false;
    if (this.enh > 0) this.masterwork = true;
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

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    labels.subType = pf1.config.ammoTypes[this.subType];
  }

  /** @inheritDoc */
  getEnhancement() {
    const enh = this.enh ?? 0;

    const mod = this._getComponentEnhancementMod();

    return {
      bonus: enh,
      virtual: mod,
      total: enh + mod,
    };
  }

  /** @inheritDoc */
  getEnhancementCost(bonus, additive = false) {
    if (additive) {
      bonus += this.enh;
      bonus += this._getComponentEnhancementMod();
    }

    const enhCosts = pf1.config.itemEnhancement.cost.weapon;
    const enhTyped = enhCosts[this.subType] ?? enhCosts.default;
    const enhCost = enhTyped[bonus - 1] ?? 0;

    return Math.floor((enhCost * pf1.config.currency.standardRate) / 50);
  }
}
