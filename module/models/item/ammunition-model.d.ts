import { AmmoData, ResourceData } from "./factory/fields";

export {};

declare module "./ammunition-model.mjs" {
  interface AmmunitionModel extends AmmoData, ResourceData {
    abundant?: boolean;
    enh?: number;
    masterwork?: boolean;
    recoverChance?: number;
    subType: AmmoTypes;
  }
}
