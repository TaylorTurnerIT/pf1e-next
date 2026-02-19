import { Activation } from "@models/fields/factory/fields";

export {};

declare module "./action.mjs" {
  // TODO (jsdoc): document the properties as well as the scope of the interface
  interface ConditionalTargetEntry {
    id: string;
    sort: number;
    label: string;
    disabled: boolean;
    simple?: boolean;
    choices?: Record<string, string>;
  }

  interface Action {
    /** @internal */
    _id: string;
    img?: string;
    description: string;
    tag?: string;
    activation: Activation;
    duration: {
      value: string;
      units: string;
      dismiss: boolean;
      concentration: boolean;
    };
    target: {
      value: string;
    };
    range: {
      value: string;
      units: string;
      maxIncrements: number;
      minValue: string;
      minUnits: string;
    };
    uses: {
      autoDeductChargesCost: string;
      perAttack: boolean;

      self: {
        value: number;
        maxFormula: string;
        per: string;
      };
    };
    measureTemplate: {
      type?: "circle" | "rect" | "cone" | "ray";
      size?: string;
      area?: keyof typeof pf1.config.areaExpansion;
      origin?: {
        self: boolean;
        center: boolean;
      };
      count?: string;
      color?: string;
      texture?: string;
    };
    bab: string;
    attackName: string;
    actionType: string;
    attackBonus: string;
    damage: {
      parts: pf1.models.action.DamagePartModel[];
      critParts: pf1.models.action.DamagePartModel[];
      nonCritParts: pf1.models.action.DamagePartModel[];
    };
    extraAttacks: {
      type: string;
      manual: pf1.models.action.ExtraAttackModel[];
      formula: {
        count: string;
        bonus: string;
        label: string;
      };
    };
    ability: {
      attack: string;
      damage: string;
      max?: number;
      damageMult: number;
      critRange: number | null;
      critMult?: number;
    };
    save: {
      dc: string;
      type: string;
      description: string;
      harmless: boolean;
    };
    notes: {
      effect: string[];
      footer: string[];
    };
    soundEffect: string;
    powerAttack: {
      multiplier: number;
      damageBonus: number;
      critMultiplier: number;
    };
    naturalAttack: {
      primary: boolean;
      secondary: {
        attackBonus: string;
        damageMult: number;
      };
    };
    /**
     * Held option
     *
     * Check source value for if this is inherited from item or not.
     */
    held: WeaponHoldType;
    nonlethal: boolean;
    splash: boolean;
    touch: boolean;
    alwaysUsable: boolean;
    ammo: {
      type: AmmoType | null;
      cost: number;
    };
    effect: string;
    area: string;
    conditionals: Collection<pf1.components.ItemConditional>;
    enh: {
      value?: number;
    };
    material: {
      normal: {
        value: string;
        custom: boolean;
      };
      addon: Set<String>;
    };
    targets?: {
      enabled?: boolean;
      disposition?: TargetDisposition;
      limit?: string;
    };
    alignments: {
      lawful: boolean;
      chaotic: boolean;
      good: boolean;
      evil: boolean;
    };
    parent?: ItemPF;
    maneuverType?: string;
  }
}
