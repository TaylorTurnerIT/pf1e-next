import { CheckboxFilter, BOOLEAN_OPERATOR } from "../checkbox.mjs";

export class CreatureSizeFilter extends CheckboxFilter {
  static id = "creature-size";
  static label = "PF1.Size";
  static type = "race";
  static indexField = "system.size";
  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;

  /** @inheritDoc */
  prepareChoices() {
    super.prepareChoices();

    // Apply labels to existing choices
    const choices = this.choices;
    const configChoices = this.constructor.getChoicesFromConfig(pf1.config.actorSizes);
    for (const choice of configChoices) {
      if (!choices.has(choice.key)) continue;
      choices.set(choice.key, choice);
    }
    this.choices = choices;
  }
}
