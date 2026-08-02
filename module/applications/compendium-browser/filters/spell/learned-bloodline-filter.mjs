import { CheckboxFilter } from "../checkbox.mjs";

export class SpellLearnedByBloodlineFilter extends CheckboxFilter {
  static id = "bloodline";
  static label = "PF1.Bloodline";
  static indexField = "system.learnedAt.bloodline";
  static booleanOperator = this.BOOLEAN_OPERATOR.OR;
  static type = "spell";
}
