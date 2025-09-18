import { CheckboxFilter } from "../checkbox.mjs";

export class SpellLearnedBySubdomainFilter extends CheckboxFilter {
  static label = "PF1.SubDomain";
  static indexField = "system.learnedAt.subDomain";
  static type = "spell";
}
