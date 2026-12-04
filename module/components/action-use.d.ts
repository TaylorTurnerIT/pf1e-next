export {};

declare module "./action-use.mjs" {
  /** A zero-based attack number or a named extra attack. */
  type AttackSelection = number | "haste" | "manyshot" | "rapidShot";

  /** The kind of generated attack, or null for the base attack. */
  type AttackType = "haste" | "manyshot" | "rapidShot" | "iterative" | "extra" | "manual" | "formulaic" | null;

  /**
   * Used by ActionUse#applyConfig() and ActionDialog
   *
   * Commonly accessed via `shared.config`
   */
  type ActionUseConfiguration = {
    /**
     * d20 roll override
     */
    dice?: string;
    /**
     * Full attack
     */
    fullAttack: boolean;
    /**
     * Attack numbers and named extra attacks to include when rolling selected attacks.
     */
    attacks?: AttackSelection[];
    /**
     * Held option
     */
    held: WeaponHoldType;

    attackBonus: string;
    damageBonus: string;

    primaryAttack: boolean;
    damageAbilityMultiplier: number | null;

    powerAttack: boolean;
    piranhaStrike: boolean;
    deadlyAim: boolean;

    haste: boolean;

    manyshot: boolean;
    rapidShot: boolean;
    pointBlankShot: boolean;

    rangeIncrement: number;
    rangeIncrementPenalty: number;
    rangePenalty: number;

    touch: boolean;

    flanking: boolean;
    highGround: boolean;
    charge: boolean;

    clCheck: boolean;
    concentration: boolean;

    areaTemplate: boolean;

    /**
     * Maximum distance between targets
     */
    targetSpacing: number | null;
  };

  export type AttackAmmo = {
    /**
     * Ammo item ID
     */
    id: string;
    /**
     * Quantity of ammo
     */
    quantity: number;
    /**
     * Is abundant?
     */
    abundant: boolean;
    /**
     * Ammo document data
     */
    data: object;
    /**
     * Ammo document
     */
    document: pf1.documents.ItemPF;
    /**
     * Is this default for the item?
     */
    isDefault: boolean;
  };

  export type AttackData = {
    /**
     * Attack name
     */
    label: string;
    /**
     * An attack bonus specific to this attack
     */
    attackBonus?: number | string;
    /**
     * A damage bonus specific to this attack
     */
    damageBonus?: number | string;
    /**
     * The ID of the ammo item used
     */
    ammo: string | null;
  };

  // TODO (jsdoc): right now keys are gibberish for an outsider. It should be properly documented.
  type ConditionalParts = {
    ["attack.normal"]?: string[];
    ["attack.crit"]?: string[];
    ["damage.normal"]?: string[];
    ["damage.crit"]?: string[];
    ["damage.nonCrit"]?: string[];
  };

  interface ActionUse {
    constructor: typeof ActionUse;
  }

  /**
   * Area placement Context
   *
   * Data provided by Foundry for region placement callbacks. Only subset is defined here.
   *
   * @hidden
   */
  type AreaPlacementContext = {
    event: PointerEvent;
    shape: foundry.data.ShapeData;
    precise: boolean;
  };
}
