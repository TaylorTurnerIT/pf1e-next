import { MaterialData, AmmoData, ResourceData } from "./factory/fields";

export {};

declare module "./feat-model.mjs" {
  interface FeatModel {
    /**
     * @hidden
     */
    constructor: typeof FeatModel;

    subType: keyof typeof pf1.config.featTypes;
    traitType?: keyof typeof pf1.config.traitTypes;
    traitCategory?: keyof typeof pf1.config.racialTraitCategories;
    racePoints?: number;
    abilityType?: keyof typeof pf1.config.abilityTypes;
    associations: {
      classes: Set<string>;
    };
    crOffset?: Formula;
    inherited: boolean;
    acquired: boolean;
    simple: boolean;
    summons: boolean;
    disabled: boolean;
    class?: Slug;

    // Factory provided types
    material: Omit<MaterialData, "countAs">;
    ammo: AmmoData;
    uses: ResourceData;
  }
}
