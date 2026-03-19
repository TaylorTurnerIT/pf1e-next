import { BOOLEAN_OPERATOR, CheckboxFilter } from "../checkbox.mjs";

export class SpellSubschoolFilter extends CheckboxFilter {
  static id = "subschool";
  static label = "PF1.Subschool";
  static indexField = "system.subschool";
  static type = "spell";
  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;

  /** @inheritDoc */
  prepareChoices() {
    super.prepareChoices();
    const choices = this.choices;

    // Merge standard config choices with custom choices
    const configChoices = this.constructor.getChoicesFromConfig(pf1.config.spellSubschools);
    for (const choice of configChoices) {
      choices.set(choice.key, choice);
    }
    this.choices = choices;
  }
}
