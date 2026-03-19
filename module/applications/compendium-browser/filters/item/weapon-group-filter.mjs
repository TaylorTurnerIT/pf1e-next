import { CheckboxFilter } from "../checkbox.mjs";

export class WeaponGroupFilter extends CheckboxFilter {
  static id = "weapon-group";
  static label = "PF1.WeaponGroups";
  static indexField = "system.weaponGroups";
  static type = "weapon";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.weaponGroups);
  }
}
