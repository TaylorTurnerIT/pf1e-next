export {};

declare global {
  /**
   * Used by ActionUse#applyConfig() and ActionDialog
   *
   * Commonly accessed via `shared.formData`
   */
  type ActionFormData = {
    /**
     * d20 roll override
     */
    d20?: string;
    /**
     * Full attack
     */
    fullAttack: boolean;
    /**
     * How many attacks to skip
     */
    skipAttacks?: number;
    /**
     * Held option
     */
    held: WeaponHoldType;

    attackBonus: string;
    damageBonus: string;

    primaryAttack: boolean;
    damageAbilityMultiplier: number | null;
    skipAttacks: number;
    powerAttack: boolean;
    haste: boolean;
    manyshot: boolean;
    rapidShot: boolean;
    pointBlankShot: boolean;
    rangeIncrement: number;
    rangeIncrementPenalty: number;
    touch: boolean;
    flanking: boolean;
    highGround: boolean;
    charge: boolean;
    clCheck: boolean;
    measureTemplate: boolean;
  };

  /**
   * A common data object used to store and share data between stages of an action's usage.
   */
  interface SharedActionData {
    /**
     * The event that triggered the action. Defaults to `null`.
     */
    event?: Event | null;

    /**
     * The singular rollData object used for all rolls in the action
     */
    rollData: object;

    /**
     * Whether the user-facing dialog should get skipped. Defaults to `false`.
     */
    skipDialog: boolean;

    /**
     * Whether a chat message should be created at the end of the action's usage. Defaults to `true`.
     */
    chatMessage: boolean;

    /**
     * Chat message once it is created.
     */
    message?: ChatMessage;

    /**
     * Base Dice
     *
     * The base dice used for the action's attack rolls.
     *
     * @defaultValue return value of {@link pf1.dice.D20RollPF.standardRoll}
     */
    dice: string;

    /**
     * Whether the action is a full attack. Defaults to `true`.
     *
     * @defaultValue true
     */
    fullAttack: boolean;

    /**
     * Bonus values to be added to the attack roll formula
     */
    attackBonus: string[];

    /**
     * Bonus values to be added to the damage roll formula
     */
    damageBonus: string[];

    /**
     * Array of attacks
     */
    attacks: AttackInstance[];

    /**
     * Array of chat attacks for this action's use
     */
    chatAttacks: pf1.actionUse.ChatAttack[];

    /**
     * The roll mode to be used for the creation of the chat message.
     *
     * @defualtValue Value of `core.rollMode` setting.
     */
    rollMode: string;

    /**
     * Whether to use a measure template
     */
    useMeasureTemplate: boolean;

    /**
     * Array of templated.
     */
    templates: MeasuredTemplateDocument & { object?: pf1.canvas.MeasuredTemplatePF }[];

    /**
     * Conditionals
     */
    conditionals?: object[];

    /**
     * Common conditionals
     */
    conditionalPartsCommon: object;

    /**
     * Will caster level check be needed?
     */
    casterLevelCheck: boolean;

    /**
     * Will concentration check be needed?
     */
    concentrationCheck: boolean;

    /**
     * Return data from script calls
     */
    scriptData: object;

    /**
     * The {@link ItemAction} this usage is based on.
     */
    action: ItemAction;

    /**
     * The {@link ItemPF} this usage is based on.
     */
    item: ItemPF;

    /**
     * Data to be passed to {@link ChatMessage.create}, excluding `content` rendered using {@link templateData} and {@link template}.
     */
    chatData: object;

    /**
     * The template to be used for the creation of the chat message.
     */
    chatTemplate: string;

    /**
     * Template document.
     */
    template?: MeasuredTemplateDocument;

    /**
     * Data used to render the chat card, passed to {@link foundry.utils.renderTemplate}.
     */
    templateData: object;

    /**
     * The number of templates to be used.
     * @defaultValue 1
     */
    templateCount: number;

    /**
     * Targeted tokens
     */
    targets: Set<Token>;

    /**
     * Usage options
     */
    useOptions: UseOptions;

    /**
     * Form data
     */
    formData: ActionFormData;

    /**
     * Baseline configuration
     */
    config: ActionFormData;

    /**
     * Baseline values
     */
    readonly baseline: object;

    /**
     * Overrides
     */
    overrides: object;

    /**
     * Declares whether the action targets tokens.
     */
    useTargets: boolean;
  }
}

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
