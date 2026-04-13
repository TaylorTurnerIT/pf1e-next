import { TextFilter } from "./text-filter.mjs";

/**
 * A filter that allows the user to input a minimum and maximum value.
 */
export class NumberRangeFilter extends TextFilter {
  /** @inheritdoc */
  static inputs = [
    { key: "min", label: "PF1.Minimum", placeholder: "0", type: "number" },
    { key: "max", label: "PF1.Mac.Label", placeholder: "∞", type: "number" },
  ];

  /** @inheritdoc */
  _parseInput(textInput, choice) {
    let parsedInput = super._parseInput(textInput, choice);

    switch (choice.key) {
      case "min":
        parsedInput = Number(parsedInput) || null;
        break;

      case "max":
        parsedInput = Number(parsedInput);
        break;

      default:
        throw new Error("Invalid choice key for NumberRangeFilter");
    }

    return parsedInput;
  }

  /** @inheritDoc */
  applyFilter(entry) {
    const value = foundry.utils.getProperty(entry, this.constructor.indexField) ?? 0;
    const min = this.choices.get("min").value ?? 0;
    const max = this.choices.get("max").value ?? Number.POSITIVE_INFINITY;
    if (value < min || value > max) return false;
    return true;
  }

  /** @inheritdoc */
  _normalizeChoices(changedChoice) {
    const min = this.choices.get("min");
    const max = this.choices.get("max");

    const minValue = min.value ?? 0;
    const maxValue = max.value ?? Number.POSITIVE_INFINITY;

    if (minValue > maxValue) {
      switch (changedChoice) {
        case "min":
          max.value = minValue;
          break;

        case "max":
          min.value = maxValue;
          break;
      }
    }
  }
}
