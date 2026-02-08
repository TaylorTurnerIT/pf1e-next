import { AmmoData, ResourceData } from "./factory/fields";

export {};

declare module "./ammo-model.mjs" {
  interface AmmoModel {
    /**
     * @hidden
     */
    constructor: typeof AmmoModel;

    subType: AmmoType;
    abundant: boolean;
    enh: number;
    masterwork: boolean;
    recoverChance: number | null;
    ammo: AmmoData;
    uses: ResourceData;
  }
}
