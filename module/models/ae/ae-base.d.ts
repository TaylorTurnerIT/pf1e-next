export {};

declare module "./ae-base.mjs" {
  interface AEBaseModel {
    /**
     * End timing
     */
    end?: DurationEndEvents | "combat";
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
  }
}
