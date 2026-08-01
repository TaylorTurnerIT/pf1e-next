import { NumberRangeFilter } from "../range-filter.mjs";

export class ItemPriceFilter extends NumberRangeFilter {
  static id = "price";
  static label = "PF1.Price.Label";
  static indexField = "system.price.base";
  static auxFields = ["system.artifact"];
  static cacheField = "price";

  _getValue(entry) {
    const value = super._getValue(entry);

    if (value > 0) {
      // Return GP, cached value is in lowest denomination
    }
    else if (entry.system.artifact) {
      // Artifacts with no explicit value have infinite cost
      return Infinity;
    }

    return 0;
  }

  _transformCached(value, entry) {
    return value / pf1.config.currency.standardRate;
  }
}
