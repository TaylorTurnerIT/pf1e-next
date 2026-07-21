export type FilterChoice = {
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

declare module "./base-filter.mjs" {
  interface BaseFilter {
    constructor: typeof BaseFilter;
  }
}
