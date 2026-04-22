export {};

declare module "./race-model.mjs" {
  interface RaceModel {
    /**
     * @hidden
     */
    constructor: typeof RaceModel;

    size: keyof typeof pf1.config.actorSizes;
    speeds: {
      land: number;
      fly: number;
      flyManeuverability: keyof typeof pf1.config.flyManeuverabilities | void;
      swim: number;
      climb: number;
      burrow: number;
    };
  }
}
