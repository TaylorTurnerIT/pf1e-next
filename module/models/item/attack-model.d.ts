import { AmmoData, MaterialData, ResourceData } from "@models/item/factory/fields";

export {};

declare module "./attack-model.mjs" {
  interface AttackModel {
    subType: keyof typeof pf1.config.attackTypes;
    weapon?: {
      category?: string;
      type?: string;
    };

    proficient?: boolean;
    masterwork?: boolean;
    enh?: number;
    held?: keyof typeof pf1.config.abilityDamageHeldMultipliers;
    broken?: boolean;
    baseTypes?: Set<string>;
    weaponGroups?: Set<string>;
    class?: string;

    // Factory produced fields
    material?: MaterialData;
    ammo?: AmmoData;
    uses?: ResourceData;
  }
}
