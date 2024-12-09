interface RechargeActorItemsOptions
  extends Exclude<Partial<NonNullable<Parameters<pf1.documents.item.ItemPF["recharge"]>[0]>>, "commit"> {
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
export type SkillData = {
  ability: "str" | "dex" | "con" | "wis" | "int" | "cha";

  /** Whether or not Armor Check Penalty applies to this skill */
  acp: boolean;

  /** Whether or not this a background skill for the option Background Skills rule */
  background?: boolean;

  /** Whether or not this is a class skill */
  cs: boolean;

  /** Whether or not this is a custom skill */
  custom?: boolean;

  /** Compendium UID for this skill */
  journal?: string;

  /** The modifier for this skill */
  mod: number;

  /** Name for custom and child skills. Otherwise look up via pf1.config.skills[id].name */
  name?: string;

  rank: number;

  /** Requires training */
  rt: boolean;

  subSkills?: { [key: string]: SkillData };
};

/**
 * SkillInfo returned by actor.getSkillInfo()
 */
export type SkillInfo = SkillData & {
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
};

/**
 * Ability Score
 */
export type AbilityScoreData = {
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
};

declare module "./actor-pf.mjs" {
  /**
   *
   */
  interface ApplyDamageOptions {
    text: string;
    target: string;

    /**
     * @defaultValue false
     */
    forceDialog?: boolean;
    /**
     * Default value for the dialog reduction input field. Not used otherwise.
     */
    reductionDefault?: string;
    /**
     * @defaultValue false
     */
    asNonlethal?: boolean;
    /**
     * Targets to apply damage to.
     */
    targets: Array<Token | Actor>;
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
    message?: ChatMessage;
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
}
