/** @import { FilterChoice } from "./base-filter"; */

/**
 * A basic filter class containing common functionality for all filters.
 *
 * Inheriting classes should define the following static properties: {@link label}, {@link indexField}.
 * Inheriting classes may define the following static properties: {@link type}.
 *
 * @abstract
 */
export class BaseFilter {
  /**
   * Auto-localize choices.
   *
   * Defaults to false due to pre-translation.
   *
   * @type {boolean}
   */
  static localizeChoices = false;

  /**
   * Auto-localize filter label
   *
   * @type {boolean}
   */
  static localizeLabel = true;

  /**
   * Prefix to add to choices before localization.
   *
   * @type {string}
   */
  static localizePrefix = "";

  /**
   * The label for this filter visible to the user.
   *
   * @abstract
   * @type {string}
   */
  static label = "";

  /**
   * The field this filter checks against its choices.
   * Will also be added to the `compendiumIndexFields` of the document's `CONFIG` object.
   *
   * @abstract
   * @type {string}
   */
  static indexField = "";

  /**
   * Field in cache that stores relevant info.
   */
  static cacheField = "";

  /**
   * Additional fields to index
   *
   * @type {Array<string> | null}
   */
  static auxFields = null;

  /**
   * Is this filter kept when all filters would normally be deactivated?
   */
  static persistent = false;

  /**
   * A convenience property to define a single `type` this filter applies to.
   *
   * @see {@link types}
   * @see {@link handledTypes}
   */
  static type = "";

  /**
   * The `type`s of document this filter applies to.
   *
   * @see {pf1.documents.ActorPF.type}
   * @see {pf1.documents.ItemPF.type}
   * @see {@link handledTypes}
   * @type {string[]}
   */
  static types = [];

  /**
   * The handlebars template used to render this filter.
   *
   * @type {string}
   */
  static TEMPLATE = "";

  /**
   * The ID of this filter used to identify it in its browser's filters.
   *
   * @type {string}
   */
  id;

  /**
   * A collection of choices for this filter.
   *
   * @type {foundry.utils.Collection<string, FilterChoice> | null}
   */
  choices = null;

  /**
   * A reference to the {@link CompendiumBrowser} this filter is used in.
   *
   * @type {pf1.applications.compendiumBrowser.CompendiumBrowser | null}
   */
  compendiumBrowser;

  /**
   * @param {pf1.applications.compendiumBrowser.CompendiumBrowser} compendiumBrowser - The compendium browser this filter is used in.
   */
  constructor(compendiumBrowser) {
    // @deprecated - Filters must have unique ID
    if (!this.constructor.id) {
      foundry.utils.logCompatibilityWarning(`CompendiumBrowser filter lacks unique ID: ${this.constructor.name}`, {
        since: "PF1 v12",
        until: "PF1 v13",
      });
    }

    Object.defineProperties(this, {
      compendiumBrowser: {
        value: compendiumBrowser,
      },
      id: {
        value: this.constructor.id || foundry.utils.randomID(),
        writable: false,
        configurable: false,
      },
    });
    this.registerIndexFields();
  }

  /**
   * The authoritative `Set` of `type`s this filter applies to.
   *
   * @type {Set<string>}
   */
  static get handledTypes() {
    return new Set([this.type, ...this.types].filter(Boolean));
  }

  /**
   * Whether this filter has any active choices.
   *
   * @type {boolean}
   */
  get active() {
    return this.choices?.some((choice) => choice.active) ?? false;
  }

  /**
   * The number of active choices.
   *
   * @type {number}
   */
  get activeChoiceCount() {
    return this.choices?.filter((choice) => choice.active).length ?? 0;
  }

  /**
   * Adds the index fields checked by this filter to the document's `CONFIG` object,
   * so that {@link CompendiumCollection#getIndex} will include them.
   */
  registerIndexFields() {
    if (!this.compendiumBrowser) return;

    // Fields with double underscore are added in the mapping process and not part of Foundry's index
    if (this.constructor.indexField.startsWith("__")) return;

    const documentName = this.compendiumBrowser.constructor.documentName;
    const compendiumIndexFields = CONFIG[documentName]?.compendiumIndexFields;
    if (
      compendiumIndexFields
      && this.constructor.indexField
      && !compendiumIndexFields.includes(this.constructor.indexField)
    ) {
      compendiumIndexFields.push(this.constructor.indexField);
    }
  }

  /**
   * Get value
   *
   * @internal
   * @param entry
   */
  _getValue(entry) {
    // Retrieve cached value if it exists, otherwise trust the index
    return this._getCached(entry) ?? this._getIndexValue(entry);
  }

  /**
   * Get value from index
   *
   * @protected
   * @param entry
   */
  _getIndexValue(entry) {
    return foundry.utils.getProperty(entry, this.constructor.indexField);
  }

  /**
   * Get cached value
   *
   * @protected
   * @param entry
   */
  _getCached(entry) {
    const field = this.constructor.cacheField;
    if (!field) return;

    const cache = entry.flags?.["pf1-next"]?.cache ?? entry.flags?.pf1?.cache;
    if (!cache) return;

    return foundry.utils.getProperty(cache, this.constructor.cacheField);
  }

  /**
   * Prepare the filter for use.
   * This step expects the compendium browser to have gathered its entries.
   */
  async setup() {
    const prior = this.choices;
    await this.prepareChoices();
    this._restoreSelection(prior);
  }

  /**
   * Prepare the choices for this filter. This is called after the compendium browser has gathered its entries.
   * By default, this will generate a list of choices from the index field of all entries in the compendium.
   */
  prepareChoices() {
    this.choices = new foundry.utils.Collection();
  }

  _restoreSelection(prior) {
    if (!prior) return;
    for (const [id, entry] of this.choices.entries()) {
      const old = prior.get(id);
      if (!old) continue;

      entry.active = old.active;
    }
  }

  /**
   * Returns whether this filter has _more than_ the given number of choices.
   * Defaults to 1, as a single choice allows for no real filtering.
   *
   * @param {number} [number=1] - The number of choices to check for
   * @returns {boolean} - Whether this filter has more than the given number of choices
   */
  hasChoices(number = 1) {
    return this.choices?.size > number;
  }

  /**
   * Reset all choices and controls to their default state (inactive)
   *
   * @abstract
   */
  reset() {}

  /**
   * Check whether an entry matches this filter.
   * If the filter is not active, this will always return true.
   *
   * @abstract
   * @param {object} entry - The entry to check against this filter
   * @returns {boolean} - Whether the entry matches this filter
   */
  applyFilter(entry) {}

  /**
   * Provide data necessary to render this filter.
   * The data object generated by {@link BaseFilter#getData} contains the minimum data not only required
   * by the filter itself, but also by the rendering {@link CompendiumBrowser}.
   *
   * @returns {object}} The data object for this filter
   */
  getData() {
    return {
      id: this.id,
      template: this.constructor.TEMPLATE,
      label: this.constructor.localizeLabel ? _loc(this.constructor.label) : this.constructor.label,
      active: this.active,
      activeCount: this.activeChoiceCount,
      choices: this.choices?.contents ?? [],
      field: this.constructor.indexField,
    };
  }

  /**
   * Activate event listeners for this filter.
   *
   * @abstract
   * @param {HTMLElement} html - The rendered HTML element for this filter only
   */
  activateListeners(html) {}
}
