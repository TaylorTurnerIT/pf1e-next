/**
 * Helper functions to make development "better"
 *
 * These have no notable utility outside of system use
 * as they mostly are convoluted datamodel type tests
 * for helping TS understand types.
 *
 * @module
 */

/**
 * Test if data model is a physical item
 *
 * @internal
 * @param {pf1.models.item.abstract.BaseItemModel} model
 * @returns {model is pf1.models.item.abstract.PhysicalItemModel}
 */
export function isPhysical(model) {
  // Do not test against datamodel to support module added physical items that don't inherit the model.
  return model.isPhysical ?? false;
}

/**
 * Test if data model is spell item
 *
 * @internal
 * @param {pf1.models.item.abstract.BaseItemModel} model
 * @returns {model is pf1.models.item.SpellModel}
 */
export function isSpell(model) {
  return model instanceof pf1.models.item.SpellModel;
}

/**
 * Test if data model is feature item
 *
 * @internal
 * @param {pf1.models.item.abstract.BaseItemModel} model
 * @returns {model is pf1.models.item.FeatModel}
 */
export function isFeature(model) {
  return model instanceof pf1.models.item.FeatModel;
}
