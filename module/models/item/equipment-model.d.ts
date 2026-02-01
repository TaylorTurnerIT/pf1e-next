import { MaterialData } from "./factory/fields";
export {};

declare module "./equipment-model.mjs" {
  interface EquipmentModel {
    subType: keyof typeof pf1.config.equipmentTypes;
    slot?: keyof typeof pf1.config.equipmentSlots.wondrous;
    equipmentSubtype?: string;
    masterwork?: boolean;
    hands?: number;
    baseTypes?: Set<string>;
    armor: {
      value?: number;
      dex?: number | null;
      acp?: number;
      enh?: number;
      material?: MaterialData;
    };
    spellFailure?: number;
  }
}
