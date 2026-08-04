export {};

declare module "./physical-item-model.mjs" {
  type WeightInfo = {
    /**
     * The weight of a single item instance, in lbs
     */
    value: number;
    /**
     * The effective total weight of the item (including quantity and contents), in lbs
     */
    total: number;
    /**
     * Weight of one item in a stack.
     */
    one: number;
    /**
     * Effective weight of contained currency for containers, in lbs
     */
    currency?: number;
    /**
     * Weight of this item, converted to the current unit system
     */
    converted: {
      value: number;
      total: number;
      one: number;
    };
  };

  interface PhysicalItemModel {
    /**
     * @hidden
     */
    constructor: typeof PhysicalItemModel;

    hp: {
      value: number;
      offset: number;
      base: number;
      max: number;
    };
    broken: boolean;
    hardness: number;
    quantity: number;
    weight: WeightInfo;
    price: {
      base: number;
      unit: CoinType;
    };
    size: keyof typeof pf1.config.actorSizes;
    resizing: boolean;
    nonhumanoid: boolean;
    /**
     * @defaultValue `true`
     */
    equipped: boolean;
    /**
     * @defaultValue `true`
     */
    carried: boolean;
    /**
     * @defaultValue `false`
     */
    timeworn: boolean;
    /**
     * @defaultValue `false`
     */
    artifact: boolean;
    /**
     * @defaultValue `false`
     */
    technology: boolean;
    /**
     * @defaultValue `false`
     */
    cursed: boolean;
    /**
     * @defaultValue `true`
     */
    identified: boolean;
    description: pf1.models.item.BaseItemModel["description"] & {
      unidentified: string;
    };
    unidentified: {
      price: number;
      name?: string;
    };
    /**
     * Caster Level
     *
     * @defaultValue `null`
     */
    cl: number | null;
    aura: {
      custom: boolean;
      school?: string;
    };

    creation: {
      dc?: number;
      description?: HTML;
      cost: {
        value?: number;
        unit?: CoinType;
      };
    };

    mods: Record<string, pf1.models.item.modifications.abstract.BaseModification>;

    parent: pf1.documents.ItemPF<PhysicalItemModel>;
  }

  type EnhancementInfo = {
    /**
     * Enhancement Bonus
     *
     * Determines bonus to hit, damage, and DR penetration
     */
    bonus: number;
    /**
     * Virtual bonus
     *
     * Only affects pricing
     */
    virtual: number;
    /**
     * Total enhancement bonus
     *
     * Determines price and DR/epic penetration
     */
    total: number;
  };

  type PriceComponent = {
    id: string;
    label: string;
    detail?: string;
    type: "flat" | "mult" | "builtIn";
    value: number;
  };

  type WeightComponent = {
    id: string;
    label: string;
    type: "flat" | "mult";
    value: number;
  };
}
