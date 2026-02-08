import { ResourceData } from "./factory/fields";

export {};

declare module "./buff-model.mjs" {
  interface BuffModel {
    /**
     * @hidden
     */
    constructor: typeof BuffModel;

    subType: keyof typeof pf1.config.buffTypes;
    active: boolean;
    level: number;
    duration: {
      value?: Formula;
      units?: keyof typeof pf1.config.effectDurations;
      end: DurationEndEvent;
    };
    conditions: Set<string>;
    hideFromToken: boolean;
    uses: ResourceData;
  }
}
