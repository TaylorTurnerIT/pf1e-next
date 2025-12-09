/**
 * Compacting Mixin
 *
 * Provides framework for automatic data pruning.
 *
 * @param {T} Base - Base datamodel
 * @returns {T} - Enriched class
 * @hideconstructor
 */
export const CompactingMixin = (Base) =>
  class extends Base {
    /**
     * @override
     * @hidden
     */
    toObject(source = true, clean = true) {
      const data = super.toObject(source);

      if (clean) this.constructor.pruneData(data);

      return data;
    }

    /**
     * Prune data
     *
     * @category Document
     * @abstract
     * @hidden
     * @param {object} source - Source data to prune
     * @returns {void}
     */
    static pruneData(source) {}
  };
