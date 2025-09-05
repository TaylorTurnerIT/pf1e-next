export {};

declare module "./base.mjs" {
  type FilterChoice = {
    /**
     * Label
     *
     * User visible label; will be localized
     */
    label: string;

    /**
     * Internal Key
     *
     * The key for this choice used to identify it
     */
    key: string;

    /**
     * Active
     */
    active?: boolean;
  };
}
