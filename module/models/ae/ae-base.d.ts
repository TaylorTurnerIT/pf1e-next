export {};

declare module "./ae-base.mjs" {
  interface AEBaseModel {
    /**
     * End timing
     */
    end?: DurationEndEvent | "combat";
    /**
     * Initiative count
     */
    initiative?: number;
    /**
     * Level
     *
     * Unused
     */
    level?: number;

    /**
     * @hidden
     * @category Foundry API
     */
    parent: pf1.documents.ActiveEffectPF;
  }
}
