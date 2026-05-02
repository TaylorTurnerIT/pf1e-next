import { ClassSavingThrowFilter } from "./saving-throw-filter.mjs";

export class ClassWillFilter extends ClassSavingThrowFilter {
  static id = "saveWill";
  static savingThrow = "will";
}
