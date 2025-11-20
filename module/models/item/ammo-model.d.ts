import { AmmoData, ResourceData } from "./factory/fields";

export {};

declare module "./ammo-model.mjs" {
  interface AmmoModel extends AmmoData, ResourceData {
    abundant?: boolean;
    enh?: number;
    masterwork?: boolean;
    recoverChance?: number;
    subType: AmmoTypes;
  }
}
