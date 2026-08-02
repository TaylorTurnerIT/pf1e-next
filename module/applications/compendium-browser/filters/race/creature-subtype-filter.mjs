import { CheckboxFilter } from "../checkbox.mjs";

export class CreatureSubTypeFilter extends CheckboxFilter {
  static id = "creatureSubtype";
  static label = "PF1.RaceSubtypePlural";
  static type = "race";
  static indexField = "system.creatureSubtypes";
  static booleanOperator = this.BOOLEAN_OPERATOR.OR;

  /** @inheritDoc */
  prepareChoices() {
    super.prepareChoices();

    // Merge standard config choices with custom choices
    const choices = this.choices;
    const configChoices = this.constructor.getChoicesFromConfig(pf1.config.creatureSubtypes);
    for (const choice of configChoices) {
      choices.set(choice.key, choice);
    }
    this.choices = choices;
  }
}
