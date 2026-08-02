import { CheckboxFilter } from "../checkbox.mjs";

export class SpellLearnedBySubdomainFilter extends CheckboxFilter {
  static id = "subdomain";
  static label = "PF1.SubDomain";
  static indexField = "system.learnedAt.subDomain";
  static booleanOperator = this.BOOLEAN_OPERATOR.OR;
  static type = "spell";
}
