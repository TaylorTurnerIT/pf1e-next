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
  attack: pf1.documents.item.ItemPF<pf1.models.item.AttackModel>[] & ItemTypesExtensions;
  /**
   * Ammunition
   */
  ammo: pf1.documents.item.ItemPF<pf1.models.item.AmmoModel>[] & ItemTypesExtensions;
  /**
   * Buffs
   */
  buff: pf1.documents.item.ItemPF<pf1.models.item.BuffModel>[] & ItemTypesExtensions;
  /**
   * Classes
   */
  class: pf1.documents.item.ItemPF<pf1.models.item.ClassModel>[] & ItemTypesExtensions;
  /**
   * Consumables
   */
  consumable: pf1.documents.item.ItemPF<pf1.models.item.ConsumableModel>[] & ItemTypesExtensions;
  /**
   * Containers
   */
  container: pf1.documents.item.ItemPF<pf1.models.item.ConsumableModel>[] & ItemTypesExtensions;
  /**
   * Equipment
   */
  equipment: pf1.documents.item.ItemPF<pf1.models.item.EquipmentModel>[] & ItemTypesExtensions;
  /**
   * Implants
   */
  implant: pf1.documents.item.ItemPF<pf1.models.item.ImplantModel>[] & ItemTypesExtensions;
  /**
   * Feats/Features
   */
  feat: pf1.documents.item.ItemPF<pf1.models.item.FeatModel>[] & ItemTypesExtensions;
  /**
   * Loot
   */
  loot: pf1.documents.item.ItemPF<pf1.models.item.LootModel>[] & ItemTypesExtensions;
  /**
   * Race
   */
  race: pf1.documents.item.ItemPF<pf1.models.item.RaceModel>[] & ItemTypesExtensions;
  /**
   * Spells
   */
  spell: pf1.documents.item.ItemPF<pf1.models.item.SpellModel>[] & ItemTypesExtensions;
  /**
   * Weapons
   */
  weapon: pf1.documents.item.ItemPF<pf1.models.item.WeaponModel>[] & ItemTypesExtensions;
};

declare module "./actor-pf.mjs" {
  interface ClassInfo {
    _id: string;
    level: number;
    unlevel: number;
    name: string;
    hd: number;
    hitDice: number;
    mythicTier: number;
    bab: number;
    hp: undefined;
    type: string;
    isBase: boolean;
    isMythic: boolean;
    savingThrows: {
      fort: number;
      ref: number;
      will: number;
    };
    casting: {
      type: string;
      progression: string;
      ability: string;
      spells: string;
      domain: number;
      offset: number;
      cantrips: boolean;
    };
    fc: {
      hp: number;
      skill: number;
      alt: number;
    };
  }

  type QuickAction = Readonly<{
    item: pf1.documents.item.ItemPF;
    name: string;
    id: string;
    type: string;
    img: string;
    isSingleUse: boolean;
    haveAnyCharges: boolean;
    maxCharge: number;
    charges: number;
    /**
     * Result of charges/chargeCost
     */
    uses: number;
    /**
     * Result of maxCharge/chargeCost
     */
    max: number;
    /**
     * Will this action regain charges instead of lose them?
     */
    recharging: boolean;
  }>;

  interface ActorPF {
    constructor: typeof ActorPF;

    classes: Record<string, ClassInfo>;

    system: pf1.models.actor.abstract.BaseActorModel;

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

  type ActorRestData = {
    /**
     * Options used for resting.
     */
    options: object;

    /**
     * Updates applied to the actor
     */
    updateData: object;

    /**
     * Updates applied to the actor's items
     */

    itemUpdates: object[];
  };

  type MobilityPenaltyResult = {
    /**
     * The maximum dexterity bonus allowed for this result.
     */
    maxDexBonus: number;
    /**
     * The armor check penalty of this result.
     */
    acp: number;
  };

  type FeatCounts = {
    /**
     * The maximum allowed feats.
     */
    max: number;
    /**
     * The current number of active feats.
     */
    active: number;
    /**
     * The current number of feats, active or not.
     */
    owned: number;
    /**
     * Feats gained by levels specifically
     */
    levels: number;
    /**
     * Mythic feats
     */
    mythic: number;
    /**
     * Feats gained by custom formula on the feats tab
     */
    formula: number;
    /**
     * Feats gained via Changes
     */
    changes: number;
    /**
     * Disabled feats
     */
    disabled: number;
    /**
     * Feats over maximum allowed
     */
    excess: number;
    /**
     * Feats under maximum allowed
     */
    missing: number;
  };

  /**
   * Options given to {@link ActorPF.performRest} affecting an actor's resting.
   */
  type ActorRestOptions = {
    /**
     * Whether the actor's health should be restored.
     */
    restoreHealth?: boolean;
    /**
     * Whether daily uses of spells and abilities should be restored.
     *
     * @defaultValue `true`
     */
    restoreDailyUses?: boolean;
    /**
     * Whether additional hit and ability score points should be restored through the Heal skill.
     *
     * @defaultValue `false`
     */
    longTermCare?: boolean;
    /**
     * The number of hours the actor will rest.
     *
     * @defaultValue `8`
     */
    hours?: number;
    /**
     * Display notification once rest processing finishes.
     *
     * @defaultValue `false`
     */
    verbose?: boolean;
  };

  type DamageInstance = {
    /**
     * Total damage in this instance
     */
    value: number;
    /**
     * Damage type data
     */
    types: {
      /**
       * Custom damage types
       */
      custom: string;
      /**
       * Standard damage types
       */
      values: string[];
    };
  };

  type ItemContextNotes = {
    /**
     * Item from which the notes are from
     */
    item: Item;
    /**
     * Note strings
     */
    notes: string[];
    /**
     * Enriched note things
     */
    enriched: string[];
  };

  type ParsedContextNoteEntry = {
    /**
     * Enriched note text
     */
    text: string;
    /**
     * Source label if any
     */
    source?: string;
  };

  /**
   * @internal
   */
  type AllNotesEntry = {
    notes: Array<pf1.components.ContextNote>;
    item: ItemPF;
  };
}
