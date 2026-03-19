import { CheckboxFilter } from "../checkbox.mjs";

export class ItemSlotFilter extends CheckboxFilter {
  static id = "slot";
  static label = "PF1.Slot";
  static indexField = "system.slot";
  static type = "equipment";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.equipmentSlots, { innerSet: true });
  }
}
