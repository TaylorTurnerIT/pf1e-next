export {};

declare module "./item.mjs" {
  /**
   * All available subtypes for items.
   *
   * @hidden
   */
  type ItemSubtypes
    = | ConsumableType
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
    readonly type: ItemTypes;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly name: string;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly id: string;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly sort: number;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly actor: pf1.documents.ActorPF | null;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly system: Model;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly apps: Record<string, foundry.applications.api.ApplicationV2>;
    /**
     * @hidden
     * @category Foundry API
     */
    readonly effects: foundry.utils.Collection<string, pf1.documents.ActiveEffectPF>;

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
    readonly collection: foundry.documents.abstract.DocumentCollection;
  }

  type ItemData<SystemData = object> = Partial<{
    _id: string;
    name: string;
    sort: string;
    system: SystemData;
    effects: Array<pf1.documents.EffectData>;
  }>;
}
