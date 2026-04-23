export {};

declare global {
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
  /**
   * All available subtypes for items.
   *
   * @hidden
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

  interface ItemPF<Model = pf1.models.item.abstract.BaseItemModel> {
    constructor: typeof ItemPF;

    /**
     * @hidden
     */
    name: string;
    /**
     * @hidden
     */
    readonly id: string;
    /**
     * @hidden
     */
    sort: number;

    /**
     * @hidden
     */
    actor: pf1.documents.actor.ActorPF | null;
    system: Model;
    /**
     * @hidden
     */
    apps: Record<string, foundry.applications.api.ApplicationV2>;
    /**
     * @hidden
     */
    effects: foundry.utils.Collection<string, pf1.documents.ActiveEffectPF>;

    type: ItemTypes;
    actions: foundry.utils.Collection<string, pf1.models.components.Action>;
    changes: foundry.utils.Collection<string, pf1.models.components.Change>;
    scriptCalls: foundry.utils.Collection<string, pf1.models.components.ScriptCall>;
    links: {
      charges: ItemPF | null;
    };
  }
}
