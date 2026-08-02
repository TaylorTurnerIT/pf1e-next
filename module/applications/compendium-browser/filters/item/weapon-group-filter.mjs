import { CheckboxFilter } from "../checkbox.mjs";

export class WeaponGroupFilter extends CheckboxFilter {
  static id = "weaponGroup";
  static label = "PF1.WeaponGroups";
  static indexField = "system.weaponGroups";
  static type = "weapon";
  static booleanOperator = this.BOOLEAN_OPERATOR.OR;

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.weaponGroups);
  }
}
