import { CheckboxFilter } from "../checkbox.mjs";

export class SpellDescriptorFilter extends CheckboxFilter {
  static id = "descriptor";
  static label = "PF1.Descriptor";
  static indexField = "system.descriptors";
  static booleanOperator = this.BOOLEAN_OPERATOR.OR;
  static type = "spell";

  /** @inheritDoc */
  async prepareChoices() {
    await super.prepareChoices();

    // Merge standard config choices with custom choices
    const choices = this.choices;
    const configChoices = this.constructor.getChoicesFromConfig(pf1.config.spellDescriptors);
    for (const choice of configChoices) {
      choices.set(choice.key, choice);
    }
    this.choices = choices;
  }
}
