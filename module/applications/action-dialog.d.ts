import { AttackAmmo } from "../components/action-use.mjs";

export {};

declare module "./action-dialog.mjs" {
  type Flags = {
    ["power-attack"]: boolean;
    ["primary-attack"]: boolean;
    ["cl-check"]: boolean;
    ["measure-template"]: boolean;
    ["haste-attack"]: boolean;
    manyshot: boolean;
    ["rapid-shot"]: boolean;
    ["point-blank-shot"]: boolean;
    flanking: boolean;
    highGround: boolean;
    charge: boolean;
    touch: boolean;
  };

  interface ActionDialog {
    constructor: typeof ActionDialog;

    base: {
      cl: number;
      sl: number;
    };
    conditionals: {
      [key: string]: {
        enabled: boolean;
        conditional: pf1.components.ItemConditional;
      };
    };
    ammoUsage: Record<string, AttackAmmoUsage>;
    rollData: object & {
      action?: {
        held?: WeaponHoldType;
      };
      item?: {
        held?: WeaponHoldType;
      };
      cl?: number;
      sl?: number;
    };
    useOptions: UseOptions;
  }

  type AttackAmmoUsage = Prettify<
    AttackAmmo & {
      /**
       * How much of this has been used
       */
      used: number;
    }
  >;
}
