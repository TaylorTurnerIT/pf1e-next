import { ClassSavingThrowFilter } from "./saving-throw-filter.mjs";

export class ClassFortitudeFilter extends ClassSavingThrowFilter {
  static id = "saveFort";
  static savingThrow = "fort";
}
