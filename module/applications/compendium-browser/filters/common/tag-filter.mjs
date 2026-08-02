import { CheckboxFilter } from "../checkbox.mjs";

export class TagFilter extends CheckboxFilter {
  static id = "tag";
  static label = "PF1.Tag.many";
  static indexField = "system.tags";
  static booleanOperator = this.BOOLEAN_OPERATOR.AND;
}
