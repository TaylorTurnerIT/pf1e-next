/**
 * Trait interface
 *
 * @template TraitKeys - List of trait types.
 * @param {Set<TraitKeys>} base - Set of traits.
 * @param {Record<TraitKeys, any> | pf1.registry.Registry} definitions - Object mapping or registry
 */
export class Trait {
  /** @type {Set<TraitKeys>} */
  base;
  /** @type {Set<TraitKeys>} */
  standard = new Set();
  /** @type {Set<TraitKeys>} */
  custom = new Set();

  /**
   * Reference to original
   *
   *  @type {Record<TraitKeys, string> | pf1.registry.Registry}
   */
  #definitions;

  /**
   * @param {Set<TraitKeys>} base - Array of elements
   * @param {Record<TraitKeys, string> | pf1.registry.Registry} definitions - Object mapping or registry
   */
  constructor(base = new Set(), definitions) {
    this.base = base;
    this.#definitions = definitions;

    const labels = this.labels;
    for (const c of base) {
      if (labels[c]) this.standard.add(c);
      else this.custom.add(c);
    }
  }

  /**
   * Labels
   *
   * @internal
   * @returns {Record<TraitKeys, string>}
   */
  get labels() {
    let cache = this.#labelCache?.deref();
    if (!cache) {
      if (this.#definitions instanceof pf1.registry.Registry) {
        cache = this.#definitions.getLabels({ sort: false });
        this.#labelCache = new WeakRef(cache);
      }
      else {
        return this.#definitions;
      }
    }
    return cache;
  }

  /** @type {WeakRef<Record<TraitKeys, string>>} */
  #labelCache;

  /**
   * Names of the traits.
   *
   * @type {string[]}
   */
  get names() {
    const labels = this.labels;
    return [...this.standard.map((t) => labels[t] || t), ...this.custom];
  }

  /**
   * All traits, both standard and custom.
   *
   * @type {Set<TraitKeys>}
   */
  get total() {
    return this.standard.union(this.custom);
  }

  /**
   * Does this trait have anything?
   *
   * @type {boolean}
   */
  get empty() {
    return this.standard.size + this.custom.size === 0;
  }

  clone({ sheet = false } = {}) {
    /** @type {Trait} */
    const clone = new this.constructor(this.base, this.#definitions);

    // Ensure modified sets are copied over
    clone.standard = new Set(this.standard);
    clone.custom = new Set(this.custom);

    if (sheet) {
      clone.cssClass = clone.empty ? "inactive" : "";

      const labels = this.labels;

      clone.selected = Object.create(null);
      for (const origId of clone.total) {
        // Semi-safe ID
        const id = pf1.utils.createTag(origId, { allowUpperCase: true, camelCase: true });

        clone.selected[id] = {
          // Label
          label: labels[origId] || origId,
          cssId: id,
        };
      }
    }

    return clone;
  }
}
