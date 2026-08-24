import { MaterialData, AmmoData, ResourceData } from "./factory/fields";
import { ArmorTypes, ShieldTypes, EquipmentSlots } from "@root/config";

export {};

declare module "./equipment-model.mjs" {
  interface EquipmentModel {
    /**
     * @hidden
     */
    constructor: typeof EquipmentModel;

    subType: keyof typeof pf1.config.equipmentTypes;
    slot: EquipmentSlots;
    equipmentSubtype?: ArmorTypes | ShieldTypes;
    masterwork: boolean;
    nonhumanoid: boolean;
    hands?: number;
    baseTypes: Set<string>;
    armor: {
      value?: number;
      dex?: number | null;
      acp?: number;
      enh: number;
      material: Omit<MaterialData, "countAs">;
    };
    spellFailure: number;
    ammo: AmmoData;
    uses: ResourceData;

    mods: Record<string, pf1.models.item.modifications.BasicModification | pf1.models.item.modifications.MagicQuality | pf1.models.item.modifications.ArmorModification>;
  }
}
