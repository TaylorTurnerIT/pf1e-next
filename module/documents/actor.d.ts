interface RechargeActorItemsOptions
  extends Exclude<Partial<NonNullable<Parameters<pf1.documents.ItemPF["recharge"]>[0]>>, "commit"> {
  /**
   * If false, return update data object instead of directly updating the actor.
   *
   * @defaultValue `true`
   */
  commit?: boolean;
}

/**
 * Raw skill data saved in actor.system.skills
 */
interface SkillData {
  ability: AbilityId;

  /** Whether Armor Check Penalty applies */
  acp: boolean;

  /** Whether or not this a background skill for the optional Background Skills rule */
  background?: boolean;

  /** Whether or not this is a class skill */
  cs: boolean;

  /** Whether or not this is a custom skill */
  custom?: boolean;

  /** Compendium UUID */
  journal?: string;

  /** Modifier */
  mod: number;

  /**
   * Name
   *
   * @remarks
   * - If not present, name is looked up from {@link pf1.config.skills}
   */
  name?: string;

  rank: number;

  /** Requires training */
  rt: boolean;

  subSkills?: Record<string, SkillData>;
}

/**
 * SkillInfo returned by actor.getSkillInfo()
 *
 * @inheritdoc
 */
interface SkillInfo extends SkillData {
  id: string;

  /**
   * Skill's full name which include's parent's name if applicable
   * e.g. Profession (Sailor)
   */
  fullName: string;

  /**
   * Info for that parent skill, if this is a sub-skill
   */
  parentSkill?: SkillInfo;

  /**
   * Actions associated to this skill.
   */
  actions?: pf1.registry.actions.SkillAction[];
}

/**
 * Ability Score
 */
interface AbilityScoreData {
  /**
   * Base value.
   */
  base: number | null;
  /**
   * Modifier derived from `base`.
   */
  baseMod: number;
  /**
   * Modifier with checks only.
   */
  checkMod: number;
  /**
   * Damage.
   */
  damage: number;
  /**
   * Drain.
   */
  drain: number;
  /**
   * Final ability modifier.
   */
  mod: number;
  /**
   * Penalty.
   */
  penalty: number;
  /**
   * Total ability score.
   */
  total: number;
  /**
   * Undrained total ability score.
   */
  undrained: number;
  /**
   * Undrained ability modifier.
   */
  unmod: number;
  /**
   * Manual penalty input.
   */
  userPenalty: number;
  /**
   * User entered value.
   */
  value: number;
}

/**
 * Source info chunk
 *
 * @todo data/handling to changes
 */
interface SourceInfo {
  /**
   * Bonus type
   */
  modifier: string;
  /**
   * Item name or other label
   */
  name: string;
  /**
   * Change operator
   */
  operator: "add" | "set";
  /**
   * Arbitrary type
   */
  type: string;
  /**
   * Change value
   */
  value: number;
  /**
   * Parent change
   */
  change: pf1.models.components.Change;
}

interface ParsedResistanceEntry {
  types: Array<string>;
  amount: number;
  formula: string;
}

interface EnrichedResistanceEntry {
  types: Array<{ id: string; name: string; data?: object }>;
  amount: number;
  formula: string;
  label: string;
  isDR: boolean;
  isER: boolean;
  custom: boolean;
  hasGeneric: boolean;
  visible: boolean;
  active: boolean;
  typeIds: Array<string>;
  value: number;
}

interface TargetedApplyDamageOptions {
  /**
   * Whether to force showing the dialog.
   */
  dialog?: boolean;

  /**
   * Value to reduce the damage or healing by after ratio has been applied.
   */
  reduction?: number;
  /**
   * @deprecated - Use reduction instead. To be removed with PF1 vNEXT+2 at latest.
   */
  reductionDefault?: number;
  /**
   * @defaultValue false
   */
  asNonlethal?: boolean;
  /**
   * Targets to apply damage to.
   *
   * Has only meaning on the static function.
   */
  targets: Array<pf1.canvas.TokenPF | pf1.documents.ActorPF>;
  /**
   * Critical multiplier as needed for Wounds & Vigor variant health rule.
   *
   * Set to 0 for non-critical hits.
   *
   * @defaultValue 0
   */
  critMult?: number;
  /**
   * Apply damage to wounds directly instead of vigor, as needed for Wounds & Vigor variant health rule.
   *
   * @defaultValue false
   */
  asWounds?: boolean;
  /**
   * Material info
   */
  material?: Set<string>;
  /**
   * Triggering event, if any.
   */
  event?: Event;
  /**
   * Chat message reference if any.
   *
   * This is to help modules overriding this function, the system does not use it.
   */
  element?: Element;
  /**
   * Chat message reference if any.
   *
   * This is to help modules overriding this function, the system does not use it.
   */
  message?: pf1.documents.ChatMessagePF;
  /**
   * General reference to what triggered this.
   *
   * Value is expected to be an UUID.
   */
  reference?: string;
  /**
   * Individual instances of damage.
   *
   * This is not processed currently by the system, though does affect apply damage dialog presentation.
   */
  instances?: Array<DamageInstance>;
  /**
   * Is this dual dealing? If enabled, healing affects both normal health and nonlethal as magical healing should.
   *
   * @defaultValue false
   */
  dualHeal?: boolean;
}

interface ApplyDamageOptions
  extends Omit<TargetedApplyDamageOptions, "targets", "reduction", "reductionDefault", "forceDialog"> {
  /**
   * Ratio
   *
   * Multiplier on the healing/damage value.
   *
   * @defaultValue 1
   */
  ratio?: number;
}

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

export type MovementInfo = {
  speed: number;
  run: boolean;
};

declare module "./actor.mjs" {
  type PhysicalItem = pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>;

  type MovementType = "walk" | "fly" | "prone" | "burrow" | "crawl";

  type Defenses = {
    /**
     * Damage Reduction
     */
    dr: unknown;
    /**
     * Energy Resistances
     */
    er: unknown;
    /**
     * Vulnerabilities
     */
    dv: unknown;
    /**
     * Immunities
     */
    di: unknown;
    /**
     * Hardness
     */
    h: number;
  };

  type EquipmentInfo = {
    armor: {
      type: pf1.config.armorTypes;
      id: string;
    };
    shield: {
      type: pf1.config.shieldTypes;
      id: string;
    };
  };

  type SourceInfoGroup = {
    negative: SourceInfo[];
    positive: SourceInfo[];
  };

  type ClassInfo = {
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
  };

  type QuickAction = Readonly<{
    item: pf1.documents.ItemPF;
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

  /**
   * All items sorted by type for `.itemTypes`.
   *
   * Also includes any module introduced types.
   */
  type ItemTypesMap = {
    [K in keyof typeof MODELS.ITEM]: Array<pf1.documents.ItemPF<InstanceType<(typeof MODELS.ITEM)[K]>>>
      & ItemTypesExtensions;
  };

  interface ActorPF<Model extends pf1.models.actor.abstract.BaseActorModel = pf1.models.actor.abstract.BaseActorModel> {
    constructor: typeof ActorPF;

    /**
     * @hidden
     * @category Foundry API
     */
    type: ActorTypes;

    classes: Record<string, ClassInfo>;

    /**
     * @hidden
     * @category Foundry API
     */
    system: Model;

    /**
     * @hidden
     * @category Foundry API
     */
    apps: Record<string, foundry.applications.api.ApplicationV2>;

    /**
     * All changes from carried items and virtual ones.
     */
    changes: foundry.utils.Collection<string, pf1.models.components.Change>;

    /**
     * Change flags
     */
    changeFlags: Set<ChangeFlag>;

    /**
     * Overrides applied by {@link pf1.models.components.Change changes}
     */
    changeOverrides: Record<string, Record<"add" | "set", Record<ModifierType, { value: number | null }>>>;

    /**
     * Item dictionary and boolean flags
     */
    itemFlags: {
      boolean: Record<string, { sources: Array<pf1.documents.ItemPF> }>;
      dictionary: Record<string, Record<string, string>>;
    };

    equipment: EquipmentInfo;

    /**
     * @hidden
     * @category Foundry API
     */
    items: foundry.abstract.EmbeddedCollection<pf1.documents.ItemPF>;

    /**
     * @hidden
     * @category Foundry API
     */
    itemTypes: ItemTypesMap;

    /**
     * @hidden
     * @category Foundry API
     */
    collection: foundry.documents.abstract.DocumentCollection;

    /**
     * @hidden
     * @category Foundry API
     */
    readonly limited: boolean;
  }

  type ItemData<SystemData = object> = Partial<{
    _id: string;
    name: string;
    sort: string;
    system: SystemData;
    items: Array<pf1.documents.ItemData>;
    effects: Array<pf1.documents.EffectData>;
  }>;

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
    item: pf1.documents.ItemPF;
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
    notes: Array<pf1.models.components.ContextNote>;
    item: pf1.documents.ItemPF;
  };

  type InitiativeResult = {
    /**
     * Initiative roll
     */
    roll: pf1.dice.D20RollPF;
    /**
     * Combatant initiative was for
     */
    combatant: pf1.documents.CombatantPF;
    /**
     * Created chat message or data for it
     */
    message: pf1.documents.ChatMessagePF | object;
  };

  export interface ActorRollOptions
    extends Omit<
      pf1.dice.D20RollOptions,
    "rollData" | "parts" | "subject" | "flavor" | "compendium" | "speaker"
    > {
  /**
   * Whether this is a maneuver and its id.
   */
    maneuver?: string | boolean | null;

    /**
     * Spell level
     */
    sl?: number;
  }
}
