import { CheckboxFilter } from "../../checkbox.mjs";

/**
 * Saving Throw Filter
 *
 * @abstract
 */
export class ClassSavingThrowFilter extends CheckboxFilter {
  static type = "class";

  /** @type {SaveId} */
  static savingThrow = "";

  static localizeLabel = false;

  static autoSort = false; // Causes illogical order (e.g. Custom, Good, Poor, None)

  static get label() {
    return pf1.config.savingThrows[this.savingThrow]?.label ?? this.savingThrow;
  }

  static get indexField() {
    return `system.savingThrows.${this.savingThrow}.value`;
  }

  /** @inheritDoc */
  prepareChoices() {
    this.choices = this.constructor.getChoicesFromConfig(pf1.config.classSavingThrows);
    this.choices.set("none", { label: game.i18n.localize("PF1.None"), key: "none" });
  }

  /** @inheritDoc */
  applyFilter(entry) {
    const result = super.applyFilter(entry);
    const value = foundry.utils.getProperty(entry, this.constructor.indexField);
    const noneFilterResult = this.choices.get("none").active && value === "";
    return result || noneFilterResult;
  }
}
