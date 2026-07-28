export {};

declare module "./trait-selector.mjs" {
  interface TraitSelector {
    document: pf1.documents.ItemPF | pf1.documents.ActorPF;

    _trait: TraitData;
  }

  /**
   * Currently stored values
   */
  type TraitData = {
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
