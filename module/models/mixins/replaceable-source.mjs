/**
 * Replaceable Source Mixin
 *
 * Adds function to the data model to replace source data.
 *
 * @see {@link https://github.com/foundryvtt/foundryvtt/issues/11792}
 *
 * @param {T} Base - Base datamodel
 * @returns {T} - Enriched class
 * @hideconstructor
 */
export const ReplaceableSourceMixin = (Base) =>
  class extends Base {
    /**
     * Replace datamodel source
     *
     * @param {object} source - New source
     * @returns {object} - Result of DataModel.updateSource()
     */
    replaceSource(source) {
      // Prevent mutations to source data
      source = foundry.utils.deepClone(source);

      // Migrate
      this.constructor.migrateData(source, { _pf1Replace: true });
      // Clean and prepare for replacement
      const cleanSource = this.constructor.cleanData(source);

      return this.updateSource(cleanSource, { recursive: false });
    }
  };
