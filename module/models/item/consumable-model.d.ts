import { ResourceData } from "./factory/fields";

export {};

declare module "./consumable-model.mjs" {
  interface ConsumableModel {
    uses?: ResourceData;
  }
}
