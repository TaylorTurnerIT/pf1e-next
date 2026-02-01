import { MaterialData, AmmoData, ResourceData } from "./factory/fields";

export {};

declare module "./feat-model.mjs" {
  interface FeatModel {
    subType: keyof typeof pf1.config.featTypes;
    traitType?: string;
    traitCategory?: string;
    racePoints?: number;
    abilityType?: keyof typeof pf1.config.abilityTypes;
    associations?: {
      classes?: Array<string>;
    };
    crOffset?: string;
    inherited?: boolean;
    acquired?: boolean;
    simple?: boolean;
    summons?: boolean;
    disabled?: boolean;
    class?: string;

    // Factory provided types
    material?: MaterialData;
    ammo?: AmmoData;
    uses?: ResourceData;
  }
}
