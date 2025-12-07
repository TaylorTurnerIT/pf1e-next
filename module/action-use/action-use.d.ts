export {};

declare module "./action-use.mjs" {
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
    document: ItemPF;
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

  export type MeasureTemplateResult = {
    /**
     * Whether an area was selected.
     */
    result: boolean;
    /**
     * Function to place the template, if an area was selected.
     */
    place: Function;
    /**
     * Function to delete the template, if it has been placed.
     */
    delete: Function;
  };

  // TODO (jsdoc): right now keys are gibberish for an outsider. It should be properly documented.
  type ConditionalParts = {
    ["attack.normal"]?: string[];
    ["attack.crit"]?: string[];
    ["damage.normal"]?: string[];
    ["damage.crit"]?: string[];
    ["damage.nonCrit"]?: string[];
  };
}
