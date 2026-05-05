/**
 * Singleton that hard rejects copies.
 *
 * @template T
 * @param {T} Base
 * @returns {T}
 */
export const Singleton = (Base) =>
  class extends Base {
    constructor(options) {
      super(options);

      if (foundry.applications.instances.has(this.constructor.DEFAULT_OPTIONS.id)) {
        throw new Error(`Can not have multiple instances of ${this.constructor.name}`);
      }
    }
  };
