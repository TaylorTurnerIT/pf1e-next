import { CheckboxFilter } from "../checkbox.mjs";

export class WeaponTypeFilter extends CheckboxFilter {
  static id = "weaponType";
  static label = "PF1.WeaponType";
  static indexField = "system.subType";
  static type = "weapon";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.weaponTypes);
  }
}
