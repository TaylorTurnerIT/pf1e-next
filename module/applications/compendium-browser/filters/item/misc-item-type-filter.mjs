import { CheckboxFilter } from "../checkbox.mjs";

export class MiscItemTypeFilter extends CheckboxFilter {
  static id = "loot-type";
  static label = "PF1.Misc.Label";
  static indexField = "system.subType";
  static type = "loot";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.lootTypes);
  }
}
