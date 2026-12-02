import { Activation } from "@models/fields/factory/fields";
import { DamagePartData } from "@models/action/damage-part-model.mjs";

export {};

/**
 * Additional options for (action) use.
 */
export type UseOptions = Partial<{
  /**
   * d20 override
   */
  dice: string;
  /**
   * Is this a full attack?
   */
  fullAttack: boolean;

  /**
   * Attacks to include in a Full Attack, rolled in their generated order.
   * Attack 0 and Manyshot are selected together when Manyshot is enabled.
   */
  attacks: pf1.components.AttackSelection[];

  /**
   * Number of generated attacks to skip from the start of a Full Attack.
   * Setting `attacks` overrides this.
   */
  skipAttacks: number;

  /**
   * Set primary attack state
   */
  primaryAttack: boolean;

  /**
   * Set caster level check state
   */
  clCheck: boolean;

  /**
   * Set measure template state
   */
  areaTemplate: boolean;

  /**
   * Set power attack state
   */
  powerAttack: boolean;

  /**
   * Set held option
   */
  held: "normal" | "2h" | "twohanded" | "oh" | "offhand";

  /**
   * Ability score damage multiplier
   */
  abilityMult: number;

  /**
   * Ammo item ID to use.
   */
  ammo: string;

  /**
   * Enable _Haste_
   */
  haste: boolean;

  /**
   * Enable _Manyshot_
   */
  manyshot: boolean;

  /**
   * Enable _Rapid Shot_
   */
  rapidShot: boolean;

  /**
   * Enable _Point-Blank Shoot_
   */
  pointBlankShot: boolean;

  /**
   * Override _Enhancement Bonus_
   */
  enhancement: number;

  /**
   * Range increment
   *
   * Defaults to first increment where you get no penalties.
   *
   * @defaultValue `1`
   */
  rangeIncrement: number;

  /**
   * Penalty per increment exceeding the first.
   *
   * @defaultValue `2`
   */
  rangeIncrementPenalty: number;

  /**
   * Final range penalty.
   *
   * @defaultValue `undefined`
   */
  rangePenalty: number;

  /**
   * Declare if targets should be shown on the chat card.
   */
  useTargets: boolean;
}>;

declare module "./action.mjs" {
  // TODO (jsdoc): document the properties as well as the scope of the interface
  interface ConditionalTargetEntry {
    id: string;
    sort: number;
    label: string;
    disabled: boolean;
    simple?: boolean;
    choices?: Record<string, string>;
  }

  interface Action {
    /**
     * @hidden
     */
    constructor: typeof Action;

    img?: string;
    description: string;
    tag?: string;
    activation: Activation;
    duration: {
      value: string;
      units: string;
      dismiss: boolean;
      concentration: boolean;
    };
    target: {
      value: string;
    };
    range: {
      value: string;
      units: string;
      maxIncrements: number;
      minValue: string;
      minUnits: string;
    };
    uses: {
      autoDeductChargesCost: string;
      perAttack: boolean;

      self: {
        value: number;
        maxFormula: string;
        per: string;
      };
    };
    areaTemplate: {
      type?: "circle" | "rectangle" | "cone" | "line";
      size?: string;
      expansion?: keyof typeof pf1.config.areaExpansion;
      origin?: {
        self: boolean;
        center: boolean;
      };
      count?: string;
      color?: string;
      texture?: string;
    };
    bab: Formula;
    attackName?: string;
    actionType: keyof typeof pf1.config.itemActionTypes;
    maneuverType?: keyof typeof pf1.registry.actions.CombatManeuvers._defaultData;
    attackBonus: Formula;
    critConfirmBonus: Formula;
    damage: {
      parts: pf1.models.action.DamagePartModel[];
      critParts: pf1.models.action.DamagePartModel[];
      nonCritParts: pf1.models.action.DamagePartModel[];
    };
    extraAttacks: {
      type: string;
      manual: pf1.models.action.ExtraAttackModel[];
      formula: {
        count: string;
        bonus: string;
        label: string;
      };
    };
    ability: {
      attack: string;
      damage: string;
      max?: number;
      damageMult: number;
      critRange: number | null;
      critMult?: number;
    };
    save: {
      dc: string;
      type: string;
      description: string;
      harmless: boolean;
    };
    notes: {
      effect: string[];
      footer: string[];
    };
    /**
     * Path to sound effect file
     */
    soundEffect: string;
    powerAttack: {
      multiplier: number;
      damageBonus: number;
      critMultiplier: number;
    };
    naturalAttack: {
      primary: boolean;
      secondary: {
        attackBonus: string;
        damageMult: number;
      };
    };
    /**
     * Held option
     *
     * Check source value for if this is inherited from item or not.
     */
    held: WeaponHoldType;
    /**
     * @defaultValue `false`
     */
    nonlethal: boolean;
    /**
     * @defaultValue `false`
     */
    splash: boolean;
    /**
     * @defaultValue `false`
     */
    touch: boolean;
    /**
     * @defaultValue `false`
     */
    alwaysUsable: boolean;
    ammo: {
      type: AmmoType | null;
      cost: number;
    };
    effect: string;
    area: string;
    conditionals: foundry.utils.Collection<string, pf1.components.ItemConditional>;
    enh: {
      value?: number;
    };
    material: Omit<MaterialInfo, "base">;
    targets?: {
      enabled?: boolean;
      disposition?: TargetDisposition;
      limit?: string;
    };
    alignments: {
      lawful: boolean;
      chaotic: boolean;
      good: boolean;
      evil: boolean;
    };

    parent?: pf1.documents.ItemPF;

    /**
     * Arbitrary flags
     *
     * Primarily for module augmentation of action data.
     *
     * @category Extension API
     */
    flags: object;
  }

  type ActionData = {
    name: string;
  } & Partial<{
    /**
     * ID
     *
     * MUST match the TOF key.
     *
     * @defaultValue Randomized
     */
    _id: string;
    /**
     * @defaultValue `null` - Inherit from parent item.
     */
    img: string;
    /**
     * @defaultValue `0`
     */
    sort: number;
    description: HTML;
    activation: Activation;
    duration: {
      value: string;
      units: string;
      dismiss: boolean;
      concentration: boolean;
    };
    target: {
      value: string;
    };
    range: {
      value: string;
      units: string;
      maxIncrements: number;
      minValue: string;
      minUnits: string;
    };
    uses: {
      cost: string;
      perAttack: boolean;
      self: {
        value: number;
        maxFormula: Formula;
        per: string;
      };
      spellPointCost: Formula;
    };
    areaTemplate: {
      type: string;
      size: Formula;
      area: string;
      origin: {
        self: boolean;
        center: boolean;
      };
      count: Formula;
      color: string;
      texture: string;
    };
    damage: {
      parts: Array<DamagePartData>;
      critParts: Array<DamagePartData>;
      nonCritParts: Array<DamagePartData>;
    };
    extraAttacks: {
      type: keyof typeof pf1.config.extraAttacks;
      manual: Array<ExtraAttackData>;
      formula: {
        count: Formula;
        bonus: Formula;
        label: string;
      };
    };
    ability: {
      attack: keyof typeof pf1.config.abilities;
      damage: keyof typeof pf1.config.abilities;
      max: number;
      damageMult: number;
      critRange: number;
      critMult: number;
    };
    save: {
      dc: Formula;
      type: keyof typeof pf1.config.savingThrows;
      description: string;
      harmless: boolean;
    };
    notes: {
      effect: Array<string>;
      footer: Array<string>;
    };
    powerAttack: {
      multiplier: number;
      damageBonus: number;
      critMultiplier: number;
    };
    naturalAttack: {
      primary: boolean;
      secondary: {
        attackBonus: Formula;
        damageMult: number;
      };
    };
    ammo: {
      type: keyof typeof pf1.config.ammoTypes;
      cost: number;
      misfire: number | null;
    };
    conditionals: Array<pf1.models.components.ConditionalData>;
    enh: {
      value: number | null;
    };
    material: Prettify<Omit<MaterialData, "base">>;
    targets: {
      enabled: boolean;
      disposition: string;
      limit: Formula;
    };
    alignments: {
      lawful: boolean;
      chaotic: boolean;
      good: boolean;
      evil: boolean;
    };
  }>
  & Partial<
    Pick<
      Action,
      | "effect"
      | "area"
      | "alwaysUsable"
      | "soundEffect"
      | "tag"
      | "bab"
      | "attackName"
      | "actionType"
      | "maneuverType"
      | "attackBonus"
      | "critConfirmBonus"
      | "held"
      | "nonlethal"
      | "splash"
      | "touch"
      | "flags"
    >
  >;
}
