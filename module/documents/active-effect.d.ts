export {};

declare module "./active-effect.mjs" {
  export interface ActiveEffectPF {
    constructor: typeof ActiveEffectPF;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly system: pf1.models.ae.AEBaseModel;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly parent: pf1.documents.ItemPF | pf1.documents.ActorPF | null;
  }

  type EffectData<SystemData = object> = Partial<{
    _id: string;
    name: string;
    img: string;
    disabled: string;
    statuses: Array<string>;
    system: SystemData;
  }>;
}
