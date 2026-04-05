import { NumberRangeFilter } from "../range-filter.mjs";

export class ItemPriceFilter extends NumberRangeFilter {
  static id = "price";
  static label = "PF1.Price";
  static indexField = "system.price";
}
