import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 *  Loot item model
 *
 * Gear, trade goods, etc.
 *
 * @hideconstructor
 */
export class LootModel extends PhysicalItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "loot",
    label: "CONFIG.Item.typeLabels.loot",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const schema = {
      ...super.defineSchema({ subType: "misc" }),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  static _migrateParentData(source) {
    if (!source.type || !source._id || !source.system) return;

    if (source.system.subType === "ammo") {
      source.flags ??= {};
      source.flags.pf1 ??= {};
      source.flags.pf1.pendingMigration ??= {};

      source.flags.pf1.pendingMigration.subType ??= source.system.extraType;
      source.flags.pf1.pendingMigration.abundant ??= source.system.abundant ?? source.flags.pf1.abundant;
      source.flags.pf1.pendingMigration.recoverChance ??= source.system.recoverChance;
    }
  }

  /** @inheritDoc */
  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.loot.${subType}.one`;
    return null;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source.extraType) delete source.extraType;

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

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "misc";
  }

  // SYSTEM GETTER OVERRIDES

  /** @inheritDoc */
  get isActive() {
    if (this.parent.inContainer) return false;
    if (this.hp.value <= 0) return false; // Destroyed
    if (this.quantity <= 0) return false;
    if (pf1.config.unequippableLoot.has(this.subType)) return true;
    return this.equipped === true;
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    if (this.showIdentified) {
      labels.subType = pf1.config.lootTypes[this.subType];
    }
  }
}
