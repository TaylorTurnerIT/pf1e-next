import { CheckboxFilter } from "../checkbox.mjs";

export class ConsumableTypeFilter extends CheckboxFilter {
  static id = "consumable-type";
  static label = "PF1.ConsumableType";
  static indexField = "system.subType";
  static type = "consumable";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.consumableTypes);
  }
}
