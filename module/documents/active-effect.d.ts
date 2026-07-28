export {};

declare module "./active-effect.mjs" {
  export interface ActiveEffectPF {
    constructor: typeof ActiveEffectPF;

    /**
     * @hidden
     * @category Foundry API
     */
    system: pf1.models.ae.AEBaseModel;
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
