export {};

declare module "./physical-item-model.mjs" {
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
    weight: {
      value: number;
      total: number;
      converted: {
        value: number;
        one: number;
        total: number;
      };
    };
    price?: number;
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
  }
}
