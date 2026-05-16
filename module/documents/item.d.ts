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

  interface ItemPF<Model = pf1.models.item.abstract.BaseItemModel> extends foundry.documents.Item {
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
    actor: pf1.documents.ActorPF | null;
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
