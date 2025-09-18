import { NumberRangeFilter } from "../number-range.mjs";

export class ItemPriceFilter extends NumberRangeFilter {
  static label = "PF1.Price";
  static indexField = "system.price";
}
