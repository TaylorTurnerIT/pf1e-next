export {};

declare module "./maneuver.mjs" {
  interface CombatManeuvers extends Registry<SubAction> {
    constructor: typeof CombatManeuvers;
  }
}
