import { CheckboxFilter } from "../checkbox.mjs";

export class CreatureCRFilter extends CheckboxFilter {
  static id = "cr";

  static label = "PF1.ChallengeRatingShort";
  static indexField = "system.details.cr.offset";
  static types = ["character", "npc"];

  /** @override */
  async prepareChoices() {
    await super.prepareChoices();

    const choices = this.choices.contents
      .map((choice) => Number(choice.key))
      .sort((a, b) => a - b)
      .map((cr) => {
        const label = pf1.utils.CR.fromNumber(cr);
        return [cr.toString(), { key: cr, label }];
      });
    this.choices = new foundry.utils.Collection(choices);
  }
}
