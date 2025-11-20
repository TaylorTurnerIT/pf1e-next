import { ItemTypesMap } from "./documents/actor/actor-base";

export {};

declare module "./migration.mjs" {
  /**
   * This is a placeholder for the PF1 system data model. Right now it allows
   * for any arbitrary data to be stored in the system document but it is meant
   * to have a more specific data model supporting all our models.
   */
  type SystemData = pf1.documents.item.ItemBasePF["system"] &
    pf1.documents.item.ItemLootPF["system"] &
    pf1.documents.item.ItemAmmunitionPF["system"];

  interface ItemData {
    flags?: { pf1?: { abundant: boolean } & { [key: string]: any } };
    type: keyof ItemTypesMap | string;
    system?: SystemData;
  }

  interface UpdateData {
    flags?: { pf1?: { abundant: boolean } & { [key: string]: any } };
    type: keyof ItemTypesMap | string;
    system?: SystemData;
  }
}
