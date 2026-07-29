import { NumberRangeFilter } from "../range-filter.mjs";

export class ItemPriceFilter extends NumberRangeFilter {
  static id = "price";
  static label = "PF1.Price.Label";
  static indexField = "system.price.base";
  static cacheField = "price";

  _transformCached(value) {
    // Return GP, cached value is in lowest denomination
    return value / pf1.config.currency.standardRate;
  }
}
