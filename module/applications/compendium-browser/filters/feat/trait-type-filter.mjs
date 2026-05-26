import { CheckboxFilter } from "../checkbox.mjs";

export class TraitTypeFilter extends CheckboxFilter {
  static id = "traitType";
  static label = "PF1.TraitType";
  static type = "feat";
  static indexField = "system.traitType";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.traitTypes);
  }
}
