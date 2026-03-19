import { CheckboxFilter } from "../checkbox.mjs";

export class EquipmentTypeFilter extends CheckboxFilter {
  static id = "equipment-type";
  static label = "PF1.EquipmentType";
  static indexField = "system.subType";
  static type = "equipment";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.equipmentTypes);
  }
}
