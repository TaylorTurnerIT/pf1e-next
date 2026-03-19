import { CheckboxFilter } from "../checkbox.mjs";

export class EquipmentSubtypeFilter extends CheckboxFilter {
  static id = "equipment-subtype";
  static label = "PF1.EquipmentSubtype";
  static indexField = "system.equipmentSubtype";
  static type = "equipment";
  static autoSort = false; // Causes illogical order (e.g. heavy armor and heavy shield are next to each other, but not heavy armor and medium armor)

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.equipmentTypes, { innerSet: true });
  }
}
