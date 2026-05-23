export {};

declare module "./container-model.mjs" {
  interface ContainerModel {
    /**
     * @hidden
     */
    constructor: typeof ContainerModel;

    items: foundry.utils.Collection<string, pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>>;

    weight: pf1.models.item.abstract.PhysicalItemModel["weight"] & {
      /**
       * Capacity limit
       */
      max: number;
      reduction: {
        /**
         * Flat weight reduction
         */
        value: number;
        /**
         * Percentage weight reduction
         */
        percent: number;
      };
    };
    currency: Record<CoinType, number>;
  }
}
