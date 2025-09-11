export {};

declare module "./ae-base.mjs" {
  type DurationEndEvent = keyof typeof pf1.config.durationEndEvents;

  interface AEBaseModel {
    /**
     * End timing
     */
    end?: DurationEndEvent;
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
