export {};

declare module "./physical-item-model.mjs" {
  interface PhysicalItemModel {
    hp?: {
      base?: number;
      value?: number;
      max?: number;
    };
    broken?: boolean;
    hardness?: number;
    quantity: number;
    weight?: {
      value?: number;
    };
    price?: number;
    size?: keyof typeof pf1.config.actorSizes;
    resizing?: boolean;
    equipped?: boolean;
    carried?: boolean;
    timeworn?: boolean;
    artifact?: boolean;
    cursed?: boolean;
    identified?: boolean;
    unidentified?: {
      price?: number;
      name?: string;
    };
    cl?: number;
    aura?: {
      custom?: boolean;
      school?: string;
    };
  }
}
