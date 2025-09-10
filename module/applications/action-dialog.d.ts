import { AttackAmmo } from "../action-use/action-use.mjs";

export {};

export module "./action-dialog.mjs" {
  interface ActionDialog {
    attributes: Record<string, string>;
    base: object;
    conditionals: object;
    ammoUsage: Record<string, AttackAmmoUsage>;
    rollData: object;
  }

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
