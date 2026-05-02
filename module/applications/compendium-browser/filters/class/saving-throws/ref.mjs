import { ClassSavingThrowFilter } from "./saving-throw-filter.mjs";

export class ClassReflexFilter extends ClassSavingThrowFilter {
  static id = "saveRef";
  static savingThrow = "ref";
}
