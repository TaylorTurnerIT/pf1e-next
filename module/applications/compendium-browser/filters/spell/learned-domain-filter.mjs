import { CheckboxFilter } from "../checkbox.mjs";

export class SpellLearnedByDomainFilter extends CheckboxFilter {
  static label = "PF1.Domain";
  static indexField = "system.learnedAt.domain";
  static type = "spell";
}
