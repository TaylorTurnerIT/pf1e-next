import { NumberRangeFilter } from "../number-range.mjs";

export class ItemCasterLevelFilter extends NumberRangeFilter {
  static label = "PF1.CasterLevel";
  static indexField = "system.cl";
}
