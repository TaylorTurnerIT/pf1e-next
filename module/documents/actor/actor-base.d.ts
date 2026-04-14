export type MovementType = "walk" | "fly" | "prone" | "burrow" | "crawl";

export type Defenses = {
  /**
   * Damage Reduction
   */
  dr: any;
  /**
   * Energy Resistances
   */
  er: any;
  /**
   * Vulnerabilities
   */
  dv: any;
  /**
   * Immunities
   */
  di: any;
  /**
   * Hardness
   */
  h: number;
};

export type MovementInfo = {
  speed: number;
  run: boolean;
};

export type SourceInfoGroup = {
  negative: SourceInfo[];
  positive: SourceInfo[];
};

/**
 * Additional functionality added to {@link Actor.itemTypes} arrays.
 */
interface ItemTypesExtensions {
  /**
   * Get item by name
   */
  getName(name: string);
  /**
   * Get item by identifier (tag)
   */
  getIdentifier(id: string);
}

/**
 * All items sorted by type.
 *
 * Also includes any module introduced types.
 */
export type ItemTypesMap = {
  /**
   * Attacks
   */
  attack: pf1.documents.item.ItemAttackPF[] & ItemTypesExtensions;
  /**
   * Ammunition
   */
  ammo: pf1.documents.item.ItemAmmunitionPF[] & ItemTypesExtensions;
  /**
   * Buffs
   */
  buff: pf1.documents.item.ItemBuffPF[] & ItemTypesExtensions;
  /**
   * Classes
   */
  class: pf1.documents.item.ItemClassPF[] & ItemTypesExtensions;
  /**
   * Consumables
   */
  consumable: pf1.documents.item.ItemConsumablePF[] & ItemTypesExtensions;
  /**
   * Containers
   */
  container: pf1.documents.item.ItemContainerPF[] & ItemTypesExtensions;
  /**
   * Equipment
   */
  equipment: pf1.documents.item.ItemEquipmentPF[] & ItemTypesExtensions;
  /**
   * Implants
   */
  implant: pf1.documents.item.ItemImplantPF[] & ItemTypesExtensions;
  /**
   * Feats/Features
   */
  feat: pf1.documents.item.ItemFeatPF[] & ItemTypesExtensions;
  /**
   * Loot
   */
  loot: pf1.documents.item.ItemLootPF[] & ItemTypesExtensions;
  /**
   * Race
   */
  race: pf1.documents.item.ItemRacePF[] & ItemTypesExtensions;
  /**
   * Spells
   */
  spell: pf1.documents.item.ItemSpellPF[] & ItemTypesExtensions;
  /**
   * Weapons
   */
  weapon: pf1.documents.item.ItemWeaponPF[] & ItemTypesExtensions;
};

declare module "./actor-base.mjs" {
  interface ActorBasePF {
    constructor: typeof ActorBasePF;

    /**
     * All changes from carried items and virtual ones.
     */
    changes: Collection<ItemChange>;

    /**
     * Source info
     *
     * Partial duplicate of {@link changes} and manual adjustments.
     *
     * @todo This structure should be removed in favor of storing the info in changes.
     */
    sourceInfo: Record<string, SourceInfoGroup>;

    /**
     * Change flags
     */
    changeFlags: Set<ChangeFlag>;

    /**
     * Overrides applied by {@link pf1.components.ItemChange changes}
     */
    changeOverrides: Record<string, Record<"add" | "set", Record<ModifierType, { value: number | null }>>>;

    /**
     * Item dictionary and boolean flags
     */
    itemFlags: {
      boolean: Record<string, { sources: Array<ItemPF> }>;
      dictionary: Record<string, Record<any>>;
    };

    /**
     * @hidden
     * @category Foundry API
     */
    items: Collection<ItemPF>;
  }
}
