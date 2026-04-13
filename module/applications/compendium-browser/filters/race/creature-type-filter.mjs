import { CheckboxFilter } from "../checkbox.mjs";

export class CreatureTypeFilter extends CheckboxFilter {
  static id = "creature-type";
  static label = "PF1.CreatureType.one";
  static type = "race";
  static indexField = "system.creatureTypes";

  /** @inheritDoc */
  prepareChoices() {
    super.prepareChoices();

    // Merge standard config choices with custom choices
    const choices = this.choices;
    const configChoices = this.constructor.getChoicesFromConfig(pf1.config.creatureTypes);
    for (const choice of configChoices) {
      choices.set(choice.key, choice);
    }
    this.choices = choices;
  }
}
