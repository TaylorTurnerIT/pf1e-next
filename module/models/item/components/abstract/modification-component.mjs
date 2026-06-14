import { BaseComponent } from "./base-component.mjs";

/**
 * Modification Component
 *
 * @internal
 * @hideconstructor
 */
export class ModificationComponent extends BaseComponent {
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

  getLabels() {
    const labels = super.getLabels();

    const weightUnit = pf1.settings.weight.metric ? pf1.config.weightUnitsShort.kg : pf1.config.weightUnitsShort.lbs;

    if (this.weight) {
      labels.tags.unshift({ value: `${pf1.utils.convertWeight(this.weight)} ${weightUnit}`, id: "weight" });
    }

    return labels;
  }
}
