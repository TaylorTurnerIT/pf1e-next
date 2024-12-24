export {};

type DurationEndEvent = keyof typeof pf1.config.durationEndEvents;

declare module "./ae-base.mjs" {
  interface AEBase {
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
