export {};

declare module "./categorized-item-picker.mjs" {
  type PickerEntry = {
    /**
     * Internal ID
     */
    key: string;
    /**
     * Display name
     */
    label?: string;
    /**
     * Optional search text override to use for filtering instead of label.
     */
    searchText?: string;
    /**
     * Unused.
     */
    icon: string;

    /**
     * Selected entry. Only one can be active.
     */
    active: boolean;
    /**
     * Parent category key
     */
    category: string;

    validity: {
      item: boolean;
      category: boolean;
    };
  };

  type PickerCategory = {
    /**
     * Internal ID
     */
    key: string;
    /**
     * Display name
     */
    label: string;

    /**
     * Entries
     */
    items: PickerEntry[];

    hidden: boolean;
    /**
     * Is selected?
     */
    active: boolean;

    hasChoices: boolean;
    hasVisibleChoices: boolean;

    validity: {
      valid: boolean;
      category: boolean;
    };
  };

  interface CategorizedItemPicker {
    constructor: typeof CategorizedItemPicker;
  }
}
