/**
 * Helper functions to make development "better"
 *
 * These have no notable utility outside of system use.
 *
 * @module
 */

/**
 * @internal
 * @param {pf1.models.item.abstract.BaseItemModel} model
 * @returns {model is pf1.models.item.abstract.PhysicalItemModel}
 */
export function isPhysical(model) {
  // Do not test against datamodel to support module added physical items that don't inherit the model.
  return model.isPhysical ?? false;
}

/**
 * @internal
 * @param {pf1.models.item.abstract.BaseItemModel} model
 * @returns {boolean}
 */
export function isSpell(model) {
  return model instanceof pf1.models.item.SpellModel;
}

/**
 * @internal
 * @param {pf1.models.item.abstract.BaseItemModel} model
 * @returns {boolean}
 */
export function isFeature(model) {
  return model instanceof pf1.models.item.FeatModel;
}
