import { BaseModification } from "./base-modification.mjs";

/**
 * Physical Modification
 *
 * Alteration to physical properties. For example armor or weapon modification.
 *
 * @internal
 * @hideconstructor
 */
export class PhysicalModification extends BaseModification {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      ...super.defineSchema(),
      weight: new fields.NumberField(),
    };
  }

  /** @inheritDoc */
  getLabels() {
    const labels = super.getLabels();

    const weightUnit = pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs;

    if (this.weight) {
      labels.tags.unshift({ value: `${pf1.utils.convertWeight(this.weight)} ${weightUnit}`, id: "weight" });
    }

    return labels;
  }
}
