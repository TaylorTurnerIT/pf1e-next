import { BOOLEAN_OPERATOR, CheckboxFilter } from "./checkbox.mjs";

export class PackFilter extends CheckboxFilter {
  static label = "PF1.Compendium";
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
    const orderedPacks = pf1.utils.naturalSort(usedPacks, "label").map((pack) => [pack.key, pack]);
    this.choices = new foundry.utils.Collection(orderedPacks);
  }
}

export class TagFilter extends CheckboxFilter {
  static label = "PF1.Tags";
  static indexField = "system.tags";
}

export class SourceFilter extends CheckboxFilter {
  /** @override */
  static label = "PF1.Source";

  /**
   * This filter requests `system.source` from the index, but operates on `__source` in the entry data
   * to support sources without an `id` (e.g. homebrew sources, or others providing only a title).
   */
  static indexField = "system.sources";

  /**
   * Change to `BOOLEAN_OPERATOR.AND` to require all sources to match instead of any.
   *
   * @type {BOOLEAN_OPERATOR}
   */
  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;

  /** @override */
  static booleanOperator = false;

  /** @override */
  prepareChoices() {
    const registrySources = pf1.registry.sources.map((source) => ({ key: source.id, label: source.name }));
    const collection = new foundry.utils.Collection(registrySources.map((choice) => [choice.key, choice]));

    for (const entry of this.compendiumBrowser.entries) {
      const sources = (entry.__source ?? [])
        .filter((source) => source.id || source.title)
        .map((source) => ({
          ...source,
          id: source.id ?? foundry.utils.randomID(),
        }));
      for (const source of sources) {
        if (!collection.has(source.id)) collection.set(source.id, { key: source.id, label: source.title });
      }
    }

    this.choices = collection;
  }

  /** @override */
  applyFilter(entry) {
    const data = (foundry.utils.getProperty(entry, this.constructor.indexField) ?? []).map((source) => source.id);
    const testMethod = this.booleanOperator === BOOLEAN_OPERATOR.OR ? "some" : "every";
    return this.choices
      .filter((choice) => choice.active)
      .map((choice) => choice.key)
      [testMethod]((key) => data.includes(key));
  }
}
