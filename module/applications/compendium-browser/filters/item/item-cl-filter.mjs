import { NumberRangeFilter } from "../range-filter.mjs";

export class ItemCasterLevelFilter extends NumberRangeFilter {
  static id = "cl";
  static label = "PF1.CasterLevel.Label";
  static indexField = "system.cl";
}
