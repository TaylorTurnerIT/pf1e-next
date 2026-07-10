import { BOOLEAN_OPERATOR, CheckboxFilter } from "../checkbox.mjs";

export class SpellLevelFilter extends CheckboxFilter {
  static id = "level";
  static label = "PF1.SpellLevel";
  static indexField = "system.level";
  static type = "spell";
  static autoSort = false; // Cantrip can appear last if true

  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;
  static booleanOperator = false;

  /** @override */
  prepareChoices() {
    const choices = this.constructor.getChoicesFromConfig(pf1.config.spellLevels);
    for (const choice of choices) {
      choice.key = Number(choice.key); // Convert string to number
    }
    this.choices = choices;
  }

  /** @override */
  applyFilter(entry) {
    const activeLearnedAtFilters = this.compendiumBrowser.filters.filter(
      (filter) => filter.active && filter.constructor.indexField.startsWith("system.learnedAt."),
    );

    // Fall back to checking whether _anything_ can learn the spell at that level
    if (activeLearnedAtFilters.length === 0) return super.applyFilter(entry);

    // Otherwise, check whether active filters match the spell's learnedAt
    const testMethod = this.booleanOperator === BOOLEAN_OPERATOR.OR ? "some" : "every";
    const activeLevelChoices = this.choices.filter((choice) => choice.active);

    // Require either any of the active filters to match if OR, or all filters to return a match if AND
    return activeLearnedAtFilters[testMethod]((filter) => {
      /** @type {Record<string, number>} */
      const learnedAt = foundry.utils.getProperty(entry, filter.constructor.indexField) ?? {};
      const activeLearnedAtChoices = filter.choices.filter((choice) => choice.active);
      // Require either one of the classes etc. to match if OR, or all classes etc. to match if AND
      return activeLearnedAtChoices[testMethod]((learnedAtChoice) => {
        const learnedAtLevel = learnedAt[learnedAtChoice.key];
        return activeLevelChoices[testMethod]((levelChoice) => levelChoice.key === learnedAtLevel);
      });
    });
  }
}
