export {};

declare module "./physical-item-model.mjs" {
  interface PhysicalItemModel {
    hp: {
      base: number;
      value: number;
      max: number;
    };
    broken: boolean;
    hardness?: number;
    quantity: number;
    weight: {
      value?: number;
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
    cursed: boolean;
    /**
     * @defaultValue `true`
     */
    identified: boolean;
    unidentified?: {
      price?: number;
      name?: string;
    };
    /**
     * Caster Level
     *
     * @defaultValue `null`
     */
    cl: number | null;
    aura?: {
      custom?: boolean;
      school?: string;
    };
  }
}
