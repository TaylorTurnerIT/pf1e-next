import { BOOLEAN_OPERATOR, CheckboxFilter } from "../checkbox.mjs";

export class SpellLearnedByClassFilter extends CheckboxFilter {
  static id = "class";
  static label = "PF1.Classes";
  static indexField = "system.learnedAt.class";
  static type = "spell";
  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;

  /** @inheritDoc */
  async prepareChoices() {
    await super.prepareChoices();

    const choices = this.choices;

    // Display human readable name instead of the class identifier
    const configChoices = this.constructor.getChoicesFromConfig(pf1.utils.packs.classIdMap);

    for (const choice of configChoices) {
      if (choices.has(choice.key)) {
        choices.set(choice.key, choice);
      }
    }

    this.choices = choices;
  }
}
