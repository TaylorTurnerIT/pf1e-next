export {};

declare module "./text.mjs" {
  type InputObject = {
    /**
     * The key to retrieve choices.
     */
    key: string;

    /**
     * Display label
     *
     * Will be localized
     */
    label?: string;

    /**
     * Active
     */
    active?: boolean;

    /**
     * Value
     */
    value?: string;

    /**
     * Placeholder
     *
     * Will be localized
     */
    placeholder?: string;

    /**
     * HTML Input Type
     *
     * @defaultValue "text"
     */
    type?: string;
  };
}
