export {};

declare module "./trait-selector.mjs" {
  interface TraitSelector {
    document: ItemPF | ActorPF;

    /**
     * Currently stored values
     */
    trait: {
      /**
       * System recognized choices
       */
      standard: Set<string>;
      /**
       * Custom choices
       */
      custom: Set<string>;
    };
  }
}
