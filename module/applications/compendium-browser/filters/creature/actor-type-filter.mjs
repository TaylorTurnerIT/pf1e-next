import { CheckboxFilter } from "../checkbox.mjs";

export class ActorTypeFilter extends CheckboxFilter {
  static id = "type";
  static label = "PF1.CompendiumBrowser.Filter.ActorType";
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
