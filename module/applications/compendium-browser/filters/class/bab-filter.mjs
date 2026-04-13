import { CheckboxFilter } from "../checkbox.mjs";

export class ClassBaseAttackBonusFilter extends CheckboxFilter {
  static id = "bab";
  static label = "PF1.BAB.Label";
  static type = "class";
  static indexField = "system.bab";
  static autoSort = false; // Causes illogical order (e.g. Custom, Good, Poor, None)

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.classBAB);
  }
}
