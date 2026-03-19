import { CheckboxFilter } from "../checkbox.mjs";

export class ClassTypeFilter extends CheckboxFilter {
  static id = "class-type";
  static label = "PF1.ClassType";
  static type = "class";
  static indexField = "system.subType";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.classTypes);
  }
}
