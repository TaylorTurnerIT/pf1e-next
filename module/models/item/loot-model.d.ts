import { ResourceData } from "./factory/fields";

export {};

declare module "./loot-model.mjs" {
  interface LootModel {
    /**
     * @hidden
     */
    constructor: typeof LootModel;

    subType: keyof typeof pf1.config.lootTypes;
    uses: ResourceData;
  }
}
