import { AttackAmmo } from "../action-use/action-use.mjs";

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
    attributes: {
      d20: string;
      "attack-bonus": string;
      "damage-bonus": string;
      "cl-offset": string;
      "sl-offset": string;
      rollMode: string;
      "damage-ability-multiplier": number | null;
      "measure-template-count": number;
      held?: WeaponHoldTypes;
      skipAttacks: number;
      rangeIncrement: number;
      rangeIncrementPenalty?: number;
      rangePenalty?: number;
    };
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
        held?: WeaponHoldTypes;
      };
      item?: {
        held?: WeaponHoldTypes;
      };
      cl?: number;
      sl?: number;
    };
    useOptions: UseOptions;
    flags: Flags;
  }

  type Flags = {
    "power-attack": boolean;
    "primary-attack": boolean;
    "cl-check": boolean;
    "measure-template": boolean;
    targets: boolean;
    "haste-attack": boolean;
    manyshot: boolean;
    "rapid-shot": boolean;
    "point-blank-shot": boolean;
    flanking: boolean;
    highGround: boolean;
    charge: boolean;
    touch: boolean;
  };

  type ActionDialogResult = {
    /**
     * d20 roll override
     */
    d20?: string;

    /**
     * Held option
     */
    held?: string;
    /**
     * Custom damage bonus
     */
    "damage-bonus"?: string;
    /**
     * ??
     */
    "damage-ability-multiplier"?: number | null;

    /**
     * High ground benefit
     */
    highGround?: boolean;
    /**
     * Flanking
     */
    flanking?: boolean;
    /**
     * Charging
     */
    charge?: boolean;
    /**
     * Haste extra attack
     */
    "haste-attack"?: boolean;
    /**
     * Power Attack enabled
     */
    "power-attack"?: boolean;

    /**
     * Full attack
     */
    fullAttack: boolean;
    /**
     * How many attacks to skip
     */
    skipAttacks?: number;
  };

  type AttackAmmoUsage = Prettify<
    AttackAmmo & {
      /**
       * How much of this has been used
       */
      used: number;
    }
  >;
}
