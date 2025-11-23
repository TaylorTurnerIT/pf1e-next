import { ItemPhysicalPF } from "./item-physical.mjs";

/**
 * Ammunition item
 *
 * Ammunition, gear, trade goods, etc.
 */
export class ItemAmmunitionPF extends ItemPhysicalPF {
  /** @inheritDoc */
  static system = Object.freeze({ ...super.system, subtypeName: true });

  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });
    labels.subType = pf1.config.ammoTypes[this.subType];

    return labels;
  }
}
