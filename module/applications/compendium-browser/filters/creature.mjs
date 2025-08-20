import { CheckboxFilter } from "./checkbox.mjs";

export class CreatureCRFilter extends CheckboxFilter {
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

export class ActorTypeFilter extends CheckboxFilter {
  static label = "PF1.ActorType";
  static indexField = "type";

  async prepareChoices() {
    await super.prepareChoices();

    const choices = Object.entries(CONFIG.Actor.typeLabels)
      .filter(([key]) => key !== "base")
      .map(([key, label]) => {
        return [key, { key, label: game.i18n.localize(label) }];
      });
    this.choices = new foundry.utils.Collection(choices);
  }
}
