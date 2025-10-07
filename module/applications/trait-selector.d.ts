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
      standard: string[];
      /**
       * Custom choices
       */
      custom: string[];
    };
  }
}
