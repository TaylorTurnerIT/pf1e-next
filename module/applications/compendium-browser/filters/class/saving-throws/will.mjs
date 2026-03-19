import { ClassSavingThrowFilter } from "./saving-throw-filter.mjs";

export class ClassWillFilter extends ClassSavingThrowFilter {
  static id = "save-will";
  static savingThrow = "will";
}
