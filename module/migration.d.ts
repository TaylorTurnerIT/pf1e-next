import { ItemTypesMap } from "./documents/actor/actor-base";

/**
 * This is a placeholder for the PF1 system data model. Right now it allows
 * for any arbitrary data to be stored in the system document but it is meant
 * to have a more specific data model supporting all our models.
 */
export type SystemData = pf1.documents.item.ItemBasePF["system"] &
  pf1.documents.item.ItemLootPF["system"] &
  pf1.documents.item.ItemAmmunitionPF["system"];

export interface ItemData {
  flags?: {
    pf1?: {
      abundant: boolean;
      pendingMigration?: {
        classAssociations?: pf1.models.components.LinkModel[];
      };
    } & { [key: string]: any };
  };
  type: keyof ItemTypesMap | string;
  system?: SystemData;
}

export interface UpdateData {
  flags?: { pf1?: { abundant: boolean } & { [key: string]: any } };
  type: keyof ItemTypesMap | string;
  system?: SystemData;
}
