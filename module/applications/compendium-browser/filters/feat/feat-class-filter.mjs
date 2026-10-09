import { CheckboxFilter } from "../checkbox.mjs";

export class FeatClassFilter extends CheckboxFilter {
  static id = "class";
  static label = "PF1.ClassPlural";
  static type = "feat";
  static indexField = "system.associations.classes";
  static booleanOperator = this.BOOLEAN_OPERATOR.OR;
}
