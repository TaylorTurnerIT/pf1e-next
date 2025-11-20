import { PhysicalItemModel } from "./physical-item-model.mjs";

/**
 * Datamodel for `loot` items
 */
export class LootModel extends PhysicalItemModel {
  static defineSchema() {
    const schema = {
      ...super.defineSchema({ subType: "misc" }),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  static migrateParentData(source) {
    if (!source.type || !source._id || !source.system) return;

    if (source.system.subType === "ammo") {
      foundry.utils.setProperty(source, "flags.pf1.pendingMigration", {
        subType: source.system.extraType,
        abundant: source.system.abundant ?? source.flags?.pf1?.abundant,
        recoverChance: source.system.recoverChance,
      });
    }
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
}
