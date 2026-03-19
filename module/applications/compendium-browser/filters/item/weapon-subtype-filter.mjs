import { CheckboxFilter } from "../checkbox.mjs";

export class WeaponSubtypeFilter extends CheckboxFilter {
  static id = "weapon-subtype";
  static label = "PF1.WeaponSubtype";
  static indexField = "system.weaponSubtype";
  static type = "weapon";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.weaponTypes, { innerSet: true });
  }
}
