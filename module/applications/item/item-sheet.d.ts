export {};

declare module "./item-sheet.mjs" {
  type DescriptionAttribute = {
    /**
     * Data path to which the input will be written
     */
    name: string;
    /**
     * Is player lied to about what they're editing. Unused.
     */
    fakeName: boolean;
    id: string;
    /**
     * Whether the input is a number (text input)
     */
    isNumber: boolean;
    /**
     * Whether the input is a boolean (checkbox)
     */
    isBoolean: boolean;
    /**
     * Whether this is a dual input for a value and a maximum value
     */
    isRange: boolean;
    /**
     * The label for the input
     */
    label: string;
    /**
     * The value that is show in the sidebar.
     *
     * Ranges require an object with `value` and `name` properties.
     */
    value: string | boolean | number | { value: string | number; name: string };
    /**
     * Maximum value for a range input
     */
    max?: { value: string | number; name: string };
    /**
     * Number of decimals to display for `number`s
     */
    decimals?: number;
    /**
     * Is {@link DescriptionAttribute#inputValue} actually used.
     */
    fakeValue?: boolean;
    /**
     * Value that will appear in the input field when it is edited,
     *overriding the default value retrieved from the item data
     * using {@link DescriptionAttribute#name}
     */
    inputValue?: string;
  };

  interface ItemSheetPF {
    item: ItemPF;
  }
}
