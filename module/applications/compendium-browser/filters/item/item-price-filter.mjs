import { NumberRangeFilter } from "../range-filter.mjs";

export class ItemPriceFilter extends NumberRangeFilter {
  static id = "price";
  static label = "PF1.Price.Label";
  static indexField = "system.price.base";
  static auxFields = ["system.artifact", "system.price.unit"];
  static cacheField = "price";

  /** @inheritDoc */
  _getValue(entry) {
    const price = entry.document?.system.getValue?.({ inLowestDenomination: false }) ?? super._getValue(entry);

    // Return explicit non-zero price
    if (price > 0) return price;
    // Artifacts with no explicit value have infinite cost
    else if (entry.system.artifact) return Infinity;
    // Otherwise zero
    return 0;
  }

  /**
   * @inheritDoc
   * @remarks
   * - Returns value in gold
   */
  _getCached(entry) {
    const value = super._getCached(entry);
    if (value === undefined) return null;

    return pf1.utils.currency.merge({ [pf1.config.currency.base]: value }, pf1.config.currency.standard);
  }

  /**
   * @inheritDoc
   * @remarks
   * - Returns value in gold
   */
  _getIndexValue(entry) {
    const price = super._getIndexValue(entry);
    if (price === undefined) return null;

    const unit = entry.system?.price?.unit || pf1.config.currency.standard;
    if (unit === pf1.config.currency.standard)
      return price;

    return pf1.utils.currency.merge({ [unit]: price }, pf1.config.currency.standard);
  }
}
