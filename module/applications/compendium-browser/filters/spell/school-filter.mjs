import { CheckboxFilter } from "../checkbox.mjs";

export class SpellSchoolFilter extends CheckboxFilter {
  static id = "school";
  static label = "PF1.SpellSchool";
  static indexField = "system.school";
  static type = "spell";

  /** @override */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.spellSchools);
  }
}
