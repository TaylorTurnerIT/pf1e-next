import { CheckboxFilter } from "../checkbox.mjs";

export class FeatTypeFilter extends CheckboxFilter {
  static id = "feat-type";
  static label = "PF1.Type";
  static type = "feat";
  static indexField = "system.subType";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.featTypes);
  }
}
