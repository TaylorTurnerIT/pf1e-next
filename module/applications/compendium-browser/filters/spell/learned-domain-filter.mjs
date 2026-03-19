import { CheckboxFilter } from "../checkbox.mjs";

export class SpellLearnedByDomainFilter extends CheckboxFilter {
  static id = "domain";
  static label = "PF1.Domain";
  static indexField = "system.learnedAt.domain";
  static type = "spell";
}
