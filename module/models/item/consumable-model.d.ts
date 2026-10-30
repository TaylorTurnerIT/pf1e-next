import { ResourceData } from "./factory/fields";

export {};

declare module "./consumable-model.mjs" {
  interface ConsumableModel {
    /**
     * @hidden
     */
    constructor: typeof ConsumableModel;

    subType: keyof typeof pf1.config.consumableTypes;
    spellType: keyof typeof pf1.config.spellcasting.kind;

    uses: ResourceData;
  }
}
