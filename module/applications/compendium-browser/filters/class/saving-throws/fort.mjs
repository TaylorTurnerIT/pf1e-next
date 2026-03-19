import { ClassSavingThrowFilter } from "./saving-throw-filter.mjs";

export class ClassFortitudeFilter extends ClassSavingThrowFilter {
  static id = "save-fort";
  static savingThrow = "fort";
}
