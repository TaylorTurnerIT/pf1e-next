import { CheckboxFilter } from "../checkbox.mjs";

export class TagFilter extends CheckboxFilter {
  static id = "tag";
  static label = "PF1.Tags";
  static indexField = "system.tags";
}
