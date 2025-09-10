import { BOOLEAN_OPERATOR, CheckboxFilter } from "./checkbox.mjs";

/**
 * Simplification of {@link pf1.registry.Source} Registry entry for {@link SourceFilter} with added data.
 */
class SourceEntry {
  /** @type {string} */
  id;
  get key() {
    return this.id;
  }

  /** @type {string} */
  label;

  /** @type {number} */
  count = 0;

  get hidden() {
    return this.count === 0;
  }

  constructor(id, label) {
    this.id = id;
    this.label = label || id;
  }
}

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

    const collator = pf1.utils.i18n.sortCollator;

    this.choices = new foundry.utils.Collection(
      usedPacks.sort((a, b) => collator.compare(a.label, b.label)).map((pack) => [pack.key, pack])
    );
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
   * This filter requests `system.sources` from the index, but operates on `__source` in the entry data
   * to support sources without an `id` (e.g. homebrew sources, or others providing only a title).
   */
  static indexField = "system.sources";

  /** @override */
  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;

  /** @override */
  static booleanOperator = false;

  /** @override */
  prepareChoices() {
    /** @type {SourceEntry[]} */
    const registrySources = pf1.registry.sources.map((source) => new SourceEntry(source.id, source.name));
    const collection = new foundry.utils.Collection(registrySources.map((choice) => [choice.key, choice]));

    // Create tag used as alternative to ensure multiple sources having same source don't do duplicates
    const placeholderId = (s) =>
      "__unknown_" + pf1.utils.createTag(s, { allowUpperCase: true, allowInitialNumbers: true });

    for (const entry of this.compendiumBrowser.entries) {
      entry.__source ??= entry.system?.sources ?? [];
      const sources = entry.__source
        .filter((source) => source.id || source.title)
        .map((source) => ({
          ...source,
          id: source.id || placeholderId(source.title),
        }));

      // Add custom entries
      for (const source of sources) {
        const choice = collection.get(source.id);
        if (choice) {
          choice.count += 1;
        } else {
          collection.set(source.id, new SourceEntry(source.id, source.title));
        }
      }
    }

    this.choices = collection;
  }

  /** @override */
  applyFilter(entry) {
    const entries = new Set(
      (foundry.utils.getProperty(entry, this.constructor.indexField) ?? []).map((source) => source.id)
    );
    const testMethod = this.booleanOperator === BOOLEAN_OPERATOR.OR ? "some" : "every";
    return this.choices
      .filter((choice) => choice.active)
      .map((choice) => choice.key)
      [testMethod]((key) => entries.has(key));
  }
}
