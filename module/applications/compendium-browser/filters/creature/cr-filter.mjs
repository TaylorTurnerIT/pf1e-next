import { CheckboxFilter } from "../checkbox.mjs";

export class CreatureCRFilter extends CheckboxFilter {
  static id = "cr";

  static label = "PF1.CR.Abbr";
  static indexField = "system.details.cr.offset"; // BUG: Not correct for all actors
  static cacheField = "cr";
  static types = ["npc", "trap", "haunt"];

  /** @override */
  async prepareChoices() {
    await super.prepareChoices();

    const choices = this.choices.contents
      .map((choice) => Number(choice.key))
      .sort((a, b) => a - b)
      .map((cr) => {
        const label = pf1.utils.fractionalToString(pf1.utils.CR.fromStep(cr));
        return [cr.toString(), { key: cr, label }];
      });
    this.choices = new foundry.utils.Collection(choices);
  }
}
