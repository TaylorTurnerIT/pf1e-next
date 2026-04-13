import { CheckboxFilter } from "../checkbox.mjs";

export class ClassSkillPointsFilter extends CheckboxFilter {
  static id = "skills";
  static label = "PF1.ItemConfig.Class.SkillsPerLevel";
  static type = "class";
  static indexField = "system.skillsPerLevel";
}
