import { CheckboxFilter } from "../checkbox.mjs";

export class ClassSkillPointsFilter extends CheckboxFilter {
  static id = "skills";
  static label = "PF1.SkillsPerLevel";
  static type = "class";
  static indexField = "system.skillsPerLevel";
}
