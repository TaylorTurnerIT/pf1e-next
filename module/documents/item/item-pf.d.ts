export {};

declare global {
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
     * Baseline configuration
     */
    config: object;

    /**
     * Overrides
     */
    overrides: object;

    /**
     * Declares whether the action targets tokens.
     */
    useTargets: boolean;
  }

  /**
   * Data required to render an item's summary or chat card, including descriptions and properties/tags/labels
   */
  interface ChatData {
    /**
     * The item's enriched description as appropriate for the current user
     */
    description: string;

    /**
     * The item's full enriched description when identified
     */
    identifiedDescription: string;

    /**
     * The item's enriched description when unidentified
     */
    unidentifiedDescription: string;

    /**
     * Additional header
     */
    headerDescription: string;

    /**
     * Additional footer
     */
    footerDescription: string;

    /**
     * The enriched description of a specific action
     */
    actionDescription?: string;

    /**
     * Additional label groups for the item and the action
     */
    properties: LabelGroup[];
  }

  /**
   * Additional options for (action) use.
   */
  interface UseOptions {
    /**
     * Set primary attack state
     */
    primaryAttack?: boolean;

    /**
     * Set caster level check state
     */
    clCheck?: boolean;

    /**
     * Set measure template state
     */
    measureTemplate?: boolean;

    /**
     * Set power attack state
     */
    powerAttack?: boolean;

    /**
     * Set held option
     */
    held?: "normal" | "2h" | "twohanded" | "oh" | "offhand";

    /**
     * Ability score damage multiplier
     */
    abilityMult?: number;

    /**
     * Ammo item ID to use.
     */
    ammo?: string;

    /**
     * Enable _Haste_
     */
    haste?: boolean;

    /**
     * Enable _Manyshot_
     */
    manyshot?: boolean;

    /**
     * Enable _Rapid Shot_
     */
    rapidShot?: boolean;

    /**
     * Enable _Point-Blank Shoot_
     */
    pointBlankShot?: boolean;

    /**
     * Override _Enhancement Bonus_
     */
    enhancement?: number;

    /**
     * Range increment
     *
     * Defaults to first increment where you get no penalties.
     *
     * @defaultValue `1`
     */
    rangeIncrement?: number;

    /**
     * Penalty per increment exceeding the first.
     *
     * @defaultValue `2`
     */
    rangeIncrementPenalty?: number;

    /**
     * Declare if targets should be shown on the chat card.
     */
    useTargets?: boolean;
  }
}

interface LabelGroup {
  /**
   * Unique identifier for the group.
   */
  id?: string;
  /**
   * Header text
   */
  header: string;
  /**
   * CSS selector
   */
  css: string;
  /**
   * Labels
   */
  value: LabelObject[];
}

interface LabelObject {
  label: string;
  source?: string;
}

declare module "./item-pf.mjs" {
  interface ItemPF {
    actions: Collection<pf1.components.Action>;
    changes: Collection<pf1.components.ItemChange>;
    scriptCalls: Collection<pf1.components.ItemScriptCall>;
    links: {
      charges: ItemPF | null;
    };
    system: pf1.models.item.abstract.BaseItemModel;
  }

  /**
   * All available subtypes for items.
   */
  type ItemSubtypes =
    | ConsumableType
    | FeatType
    | AmmoType
    | keyof typeof pf1.config.attackTypes
    | keyof typeof pf1.config.classTypes
    | keyof typeof pf1.config.weaponTypes
    | keyof typeof pf1.config.implantTypes
    | keyof typeof pf1.config.buffTypes;
}
