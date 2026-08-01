export {};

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

declare module "./item.mjs" {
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

  interface ItemPF<Model extends pf1.models.item.abstract.BaseItemModel = pf1.models.item.abstract.BaseItemModel> extends foundry.documents.Item {
    constructor: typeof ItemPF;

    /**
     * @hidden
     * @category Foundry API
     */
    type: ItemTypes;

    /**
     * @hidden
     * @category Foundry API
     */
    name: string;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly id: string;
    /**
     * @hidden
     * @category Foundry API
     */
    sort: number;

    /**
     * @hidden
     * @category Foundry API
     */
    actor: pf1.documents.ActorPF | null;
    /**
     * @hidden
     * @category Foundry API
     */
    system: Model;
    /**
     * @hidden
     * @category Foundry API
     */
    apps: Record<string, foundry.applications.api.ApplicationV2>;
    /**
     * @hidden
     * @category Foundry API
     */
    effects: foundry.utils.Collection<string, pf1.documents.ActiveEffectPF>;

    actions: foundry.utils.Collection<string, pf1.models.components.Action>;
    changes: foundry.utils.Collection<string, pf1.models.components.Change>;
    scriptCalls: foundry.utils.Collection<string, pf1.models.components.ScriptCall>;
    links: {
      charges: pf1.documents.ItemPF | null;
    };

    /**
     * @hidden
     * @category Foundry API
     */
    collection: foundry.documents.abstract.DocumentCollection;
  }

  type ItemData<SystemData = object> = Partial<{
    _id: string;
    name: string;
    sort: string;
    system: SystemData;
    effects: Array<pf1.documents.EffectData>;
  }>;
}
