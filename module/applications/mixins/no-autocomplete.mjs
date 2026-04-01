/**
 * No Autocomplete mixin
 *
 * DocumentSheetV2 and its descendants have this built-in, anything else needs this mixin.
 *
 * @internal
 * @template T
 * @param {T} Base
 * @returns {T}
 */
export const NoAutocomplete = (Base) =>
  class extends Base {
    /** @override */
    async _renderFrame(options) {
      const frame = await super._renderFrame(options);
      frame.autocomplete = "off";
      return frame;
    }
  };
