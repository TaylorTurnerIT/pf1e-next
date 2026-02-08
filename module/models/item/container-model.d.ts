export {};

declare module "./container-model.mjs" {
  interface ContainerModel {
    /**
     * @hidden
     */
    constructor: typeof ContainerModel;

    items: Collection<pf1.documents.item.ItemPhysicalPF>;
    weight: pf1.models.item.PhysicalItemModel["weight"] & {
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
