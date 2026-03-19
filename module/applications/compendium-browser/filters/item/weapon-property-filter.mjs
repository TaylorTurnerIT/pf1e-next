import { CheckboxFilter } from "../checkbox.mjs";

export class WeaponPropertyFilter extends CheckboxFilter {
  static id = "weapon-property";
  static label = "PF1.WeaponProperties";
  static indexField = "system.properties";
  static type = "weapon";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.weaponProperties);
  }
}
