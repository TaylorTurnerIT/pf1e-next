import { CheckboxFilter } from "../checkbox.mjs";

export class ClassHitDieFilter extends CheckboxFilter {
  static id = "hd";
  static label = "PF1.HitDie";
  static type = "class";
  static indexField = "system.hd";
}
