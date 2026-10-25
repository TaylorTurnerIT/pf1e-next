export {};

declare module "./container-model.mjs" {
  type ContainerWeightInfo = pf1.models.item.abstract.PhysicalItemModel["weight"] & {
    /**
     * Weight of contained items and currency, in lbs
     */
    contents?: number;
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
      /**
       * Percent converted to ratio
       */
      ratio: number;
    };
    converted: pf1.models.item.abstract.PhysicalItemModel["weight"]["converted"] & {
      contents: number;
    };
  };

  interface ContainerModel {
    /**
     * @hidden
     */
    constructor: typeof ContainerModel;

    items: foundry.utils.Collection<string, pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>>;
    weight: ContainerWeightInfo;
    quickAccess: boolean;
    currency: Record<CoinType, number>;
  }
}
