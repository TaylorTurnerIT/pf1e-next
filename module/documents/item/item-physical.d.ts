export {};

declare module "./item-physical.mjs" {
  /**
   * Weight Data
   * An item's `weight` data. The only property to be stored is `value`, from which all other values are derived.
   *
   * @see {@link ItemPhysicalPF.prepareWeight} for generation
   * @remarks A weight property is considered "effective" if it is the value that is added to its parent's weight.
   *          An item with a weight of 10 lbs in a container with 50% weight reduction would increase
   *          the container's effective `weight.total` by 5 lbs, but increases the container's `weight.contents` weight by 10 lbs.
   */
  type WeightData = {
    /**
     * The weight of a single item instance, in lbs
     */
    value: number;
    /**
     * The effective total weight of the item (including quantity and contents), in lbs
     */
    total: number;
    /**
     * Effective weight of contained currency for containers, in lbs
     */
    currency?: number;
    /**
     * Weight of contained items and currency, in lbs
     */
    contents?: number;
    /**
     * Weight of this item, converted to the current unit system
     */
    converted: {
      /**
       * The weight of a single item instance, in world units
       */
      value: number;
      /**
       * The effective total weight of the item (including quantity and contents), in world units
       */
      total: number;
      /**
       * Weight of contained items and currency, in world units
       */
      contents?: number;
    };
  };
}
