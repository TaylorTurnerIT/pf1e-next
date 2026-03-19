import { CheckboxFilter, BOOLEAN_OPERATOR } from "../checkbox.mjs";

export class CreatureSubTypeFilter extends CheckboxFilter {
  static id = "creature-subtype";
  static label = "PF1.RaceSubtypePlural";
  static type = "race";
  static indexField = "system.creatureSubtypes";
  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;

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
