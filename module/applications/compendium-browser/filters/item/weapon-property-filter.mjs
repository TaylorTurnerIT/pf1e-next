import { CheckboxFilter } from "../checkbox.mjs";

export class WeaponPropertyFilter extends CheckboxFilter {
  static id = "weaponProperty";
  static label = "PF1.WeaponProperties";
  static indexField = "system.properties";
  static type = "weapon";
  static booleanOperator = this.BOOLEAN_OPERATOR.OR;

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.weaponProperties);
  }
}
