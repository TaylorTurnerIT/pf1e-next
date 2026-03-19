import { CheckboxFilter } from "../checkbox.mjs";

export class CreatureTypeFilter extends CheckboxFilter {
  static id = "creature-type";
  static label = "PF1.CreatureType";
  static type = "race";
  static indexField = "system.creatureTypes";

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.creatureTypes);
  }
}
