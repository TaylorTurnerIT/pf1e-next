import { ItemPF } from "./item-pf.mjs";

/**
 * Abstract class for physical items.
 *
 * @deprecated
 */
export class ItemPhysicalPF extends ItemPF {
  /** @inheritDoc */
  async getDescription({ body = true, identified = false } = {}) {
    let bodyContent = "";
    if (body) bodyContent = identified ? this.system.description.value : this.system.description.unidentified;
    return bodyContent;
  }

  // DEPRECATED

  /**
   * Returns the displayed value of an item according to multiple options
   *
   * @deprecated Use {@link pf1.models.item.abstract.PhysicalItemModel.getValue} instead.
   * @param {object} [options] - Various optional parameters affecting value calculations
   * @param {boolean} [options.recursive=true] - Whether the value of contained items should be included
   * @param {number} [options.sellValue=0.5] - The sell value multiplier
   * @param {boolean} [options.inLowestDenomination=false] - Whether the value should be returned in the lowest denomination
   * @param {boolean} [options.forceUnidentified=false] - Override whether the value should use the unidentified price
   * @param {boolean} [options.single=false] - Return value of singular item instead of the actual stack. Disables recursive option.
   * @param {boolean} [options.identical=false] - Treat all items in stack as identical (same number of charges).
   * @param {boolean} [options.maximized=false] - Pretend as if the items were fresh  (full charges)
   * @returns {number} The item's value
   */
  getValue(options = {}) {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#getValue() is deprecated in favor of PhysicalItemModel#getValue()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    if (options.sellValue !== 1) {
      options.type = "resale"; // Assume default resale handling
      foundry.utils.logCompatibilityWarning("PhysicalItemModel#getValue() does not use sellValue option", {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      });
    }
    return this.system.getValue(options);
  }

  /**
   * Can equip currently?
   *
   * @deprecated
   * @type {boolean}
   */
  get canEquip() {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#canEquip is deprecated in favor of PhysicalItemModel#canEquip",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.canEquip;
  }

  /**
   * @deprecated
   * @type {boolean}
   */
  get isBroken() {
    foundry.utils.logCompatibilityWarning(
      "ItemPhysicalPF#isBroken is deprecated in favor of PhysicalItemModel#isBroken",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.isBroken;
  }
}
