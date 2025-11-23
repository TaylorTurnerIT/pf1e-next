import { ItemPhysicalPF } from "./item-physical.mjs";

/**
 * Loot item
 *
 * Gear, trade goods, etc.
 *
 * @deprecated
 */
export class ItemLootPF extends ItemPhysicalPF {
  /** @inheritDoc */
  static system = Object.freeze({ ...super.system, subtypeName: true });

  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });

    if (this.system.showIdentified) {
      labels.subType = pf1.config.lootTypes[this.subType];
    }

    return labels;
  }
}
