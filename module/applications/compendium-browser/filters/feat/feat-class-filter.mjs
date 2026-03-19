import { CheckboxFilter, BOOLEAN_OPERATOR } from "../checkbox.mjs";

export class FeatClassFilter extends CheckboxFilter {
  static id = "class";
  static label = "PF1.Classes";
  static type = "feat";
  static indexField = "system.associations.classes";
  static defaultBooleanOperator = BOOLEAN_OPERATOR.OR;
}
