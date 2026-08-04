import { MaterialData, ResourceData, AmmoData } from "./factory/fields";

export {};

declare module "./weapon-model.mjs" {
  type WeaponSubTypes = Exclude<keyof (typeof pf1.config.weaponTypes)[WeaponModel["subType"]], "_label">;

  interface WeaponModel {
    /**
     * @hidden
     */
    constructor: typeof WeaponModel;

    subType: WeaponType;
    weaponSubtype: WeaponSubTypes;
    proficient: boolean;
    masterwork: boolean;
    nonhumanoid: boolean;
    enh: number;
    held: keyof typeof pf1.config.abilityDamageHeldMultipliers;
    hands: number;
    baseTypes?: Set<string>;
    weaponGroups?: Set<WeaponGroup>;
    properties?: Set<WeaponProperty>;

    // Factory types
    material: Omit<MaterialData, "countAs">;
    ammo: AmmoData;
    uses: ResourceData;

    mods: Record<string, pf1.models.item.modifications.BasicModification | pf1.models.item.modifications.MagicQuality | pf1.models.item.modifications.WeaponModification>;
  }
}
