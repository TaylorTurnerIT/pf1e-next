import { AmmoData, MaterialData, ResourceData } from "@models/item/factory/fields";

export {};

declare module "./attack-model.mjs" {
  interface AttackModel {
    /**
     * @hidden
     */
    constructor: typeof AttackModel;

    subType: keyof typeof pf1.config.attackTypes;
    weapon?: {
      category?: WeaponType;
      type?: string;
    };

    proficient: boolean;
    masterwork: boolean;
    enh: number | null;
    held: keyof typeof pf1.config.abilityDamageHeldMultipliers;
    broken: boolean;
    technology: boolean;
    baseTypes: Set<string>;
    weaponGroups: Set<WeaponGroup>;
    properties: Record<WeaponProperty, boolean>;
    class?: Slug;

    // Factory produced fields
    material: Omit<MaterialInfo, "countAs">;
    ammo: AmmoData;
    uses: ResourceData;
  }

  type AttackData = {
    subType: keyof typeof pf1.config.attackTypes;
    weapon?: {
      category?: WeaponType;
      type?: string;
    };

    proficient: boolean;
    masterwork: boolean;
    enh: number | null;
    held: keyof typeof pf1.config.abilityDamageHeldMultipliers;
    broken: boolean;
    technology: boolean;
    baseTypes: Set<string>;
    weaponGroups: Set<WeaponGroup>;
    properties: Record<WeaponProperty, boolean>;
    class?: Slug;

    // Factory produced fields
    material: Omit<MaterialData, "countAs">;
    ammo: AmmoData;
    uses: ResourceData;
  };
}
