import { MaterialData, ResourceData, AmmoData } from "./factory/fields";

export {};

declare module "./weapon-model.mjs" {
  interface WeaponModel {
    weaponSubtype?: string;
    proficient?: boolean;
    masterwork?: boolean;
    enh?: number;
    held?: keyof typeof pf1.config.abilityDamageHeldMultipliers;
    hands?: number;
    baseTypes?: Set<string>;
    subType?: WeaponTypes;
    weaponGroups?: Set<string>;
    properties?: Record<string, boolean>;

    // Factory types
    material?: MaterialData;
    ammo?: AmmoData;
    uses?: ResourceData;
  }
}
