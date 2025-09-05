export {};

declare module "./internal.mjs" {
  type BuffTargetItem = {
    /**
     * The buff target's label.
     */
    label?: string;
    /**
     * The buff target's category.
     */
    category: string;
    /**
     * The URL to an icon.
     */
    icon?: string;
    /**
     * If true, this target has no type
     */
    untyped?: boolean;
    /**
     * Buff type limitations
     */
    types: {
      /**
       * A list of disallowed buff types
       */
      exclude: string[];
      /**
       * A list of allowed buff types. Supersedes types.exclude if supplied, and disallows all other types
       */
      include: string[];
    };
  };
}
