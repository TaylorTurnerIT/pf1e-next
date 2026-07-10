import { CheckboxFilter } from "../checkbox.mjs";

export class PackFilter extends CheckboxFilter {
  static id = "pack";

  static label = "PF1.Compendium.one";
  static indexField = "__pack";

  /** @override */
  prepareChoices() {
    const entries = this.compendiumBrowser?.entries.contents;

    const usedPacks = this.compendiumBrowser?.packs
      ?.filter((pack) => entries.some((entry) => entry.__pack === pack.collection))
      .map((pack) => {
        const label = pack.metadata.label;
        return { key: pack.collection, label: game.i18n.has(label) ? game.i18n.localize(label) : label };
      });

    const collator = pf1.utils.i18n.sortCollator;

    this.choices = new foundry.utils.Collection(
      usedPacks.sort((a, b) => collator.compare(a.label, b.label)).map((pack) => [pack.key, pack]),
    );
  }
}
