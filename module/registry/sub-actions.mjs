import { Registry, RegistryEntry } from "./base-registry.mjs";

/**
 * @experimental
 */
export class SubAction extends RegistryEntry {
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      baseDC: new fields.StringField({
        initial: undefined,
        required: false,
        validate: (value) => Roll.validate(value),
      }),
      img: new fields.FilePathField({ blank: false, initial: undefined, categories: ["IMAGE"] }),
      activation: new fields.SchemaField({
        cost: new fields.NumberField({ initial: undefined, required: false }),
        type: new fields.StringField({
          initial: undefined,
          required: false,
          choices: () => pf1.config.abilityActivationTypes,
        }),
        unchained: new fields.SchemaField({
          cost: new fields.NumberField({ initial: undefined, required: false }),
          type: new fields.StringField({
            initial: undefined,
            required: false,
            choices: () => pf1.config.abilityActivationTypes_unchained,
          }),
        }),
      }),
    };
  }

  /**
   * Given the current action and the given data it resolves the base DC for this action.
   *
   * @param {Record<string, never>} data - The data for formula resolution.
   * @returns {Roll | undefined} The resolved DC.
   */
  evaluateDC(data = {}) {
    if (!this.baseDC) return;

    const resolvedFormula = Roll.replaceFormulaData(this.baseDC, data);
    return new Roll(resolvedFormula).evaluateSync();
  }

  /**
   * Simple consistent selection ID
   *
   * This may lose accuracy if used in general.
   *
   * @experimental
   * @type {string}
   */
  get selectId() {
    return this.id;
  }
}

export class AbilityAction extends SubAction {
  /** @inheritDoc */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      _id: new fields.StringField({
        required: true,
        blank: false,
        readonly: true,
        // Validating the format is `<ability>.<action>`
        validate: (value) => {
          const parts = value.split(".");
          if (parts.length !== 2) return false;
          const [abilityId, actionId] = parts;
          if (!(abilityId in pf1.config.abilities)) return false;
          return /^\w+$/.test(actionId);
        },
      }),
      name: new fields.StringField({
        required: false,
        localize: true,
        initial: (data) => `PF1.AbilityActions.${data._id}.Label`,
      }),
    };
  }

  prepareData() {
    super.prepareData();

    const [abilityId, actionId] = this._id.split(".");

    Object.defineProperties(this, {
      abilityId: {
        value: abilityId,
        enumerable: false,
        writable: false,
        configurable: true,
      },
      actionId: {
        value: actionId,
        enumerable: false,
        writable: false,
        configurable: true,
      },
    });
  }

  /** @inheritDoc */
  get selectId() {
    return this.actionId;
  }
}

/**
 * The singleton registry of ability checks sub-actions.
 *
 * At runtime this registry is accessible as `pf1.registry.abilityChecks`.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @augments {Registry<SubAction>}
 * @type {Registry<SubAction>}
 */
export class AbilityChecks extends Registry {
  /** @inheritDoc */
  static model = AbilityAction;

  /**
   * Returns all actions for the given ability.
   *
   * @param {string} abilityId - The ability to which these actions are associated.
   * @returns {Record<string, AbilityAction>} The sub-actions associated to the ability.
   */
  getAbility(abilityId) {
    /** @type {AbilityAction[]} */
    const ablActions = this.filter((/** @type {AbilityAction} */ action) => action.abilityId === abilityId);
    return Object.fromEntries(ablActions.map((action) => [action.actionId, action]));
  }

  /** @inheritDoc */
  static _defaultData = /** @type {pf1.registry.AbilityAction[]} */ ([
    {
      _id: "str.breakDoor",
    },
    {
      _id: "con.drowning",
      baseDC: "10[Base] + @rounds[Rounds drowning]",
    },
    {
      _id: "con.forcedMarch",
      baseDC: "10[Base] + 2 * @hours[Hours]",
    },
    {
      _id: "con.stabilize",
      baseDC: "10[Base]",
    },
    {
      _id: "con.starvation",
      baseDC: "10[Base] + @previous[No. previous checks]",
    },
    {
      _id: "con.suffocation",
      baseDC: "10[Base] + @successes[No. previous successes]",
    },
    {
      _id: "con.run",
      baseDC: "10[Base] + @previous[No. previous checks]",
    },
    {
      _id: "con.thirst",
      baseDC: "10[Base] + @previous[No. previous checks]",
    },
  ]);
}

/**
 * @type {AbilityChecks}
 */
export let abilityChecks;

export class CombatManeuver extends SubAction {
  /** @inheritDoc */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      name: new fields.StringField({
        required: false,
        localize: true,
        initial: (data) => `PF1.CombatManeuvers.${data._id}`,
      }),
    };
  }
}

/**
 * The singleton registry of combat maneuvers sub-actions.
 *
 * At runtime this registry is accessible as `pf1.registry.combatManeuvers`.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @augments {Registry<SubAction>}
 * @type {Registry<SubAction>}
 */
export class CombatManeuvers extends Registry {
  /** @inheritDoc */
  static model = CombatManeuver;

  /** @inheritDoc */
  static _defaultData = /** @type {pf1.registry.CombatManeuver[]} */ ([
    {
      _id: "bullRush",
      img: "systems/pf1/icons/combat-maneuvers/bull-rush.svg",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "dirtyTrick",
      img: "systems/pf1/icons/combat-maneuvers/dirty-trick.svg",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "disarm",
      img: "systems/pf1/icons/combat-maneuvers/disarm.svg",
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
    {
      _id: "drag",
      img: "icons/svg/thrust.svg",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "grapple",
      img: "systems/pf1/icons/conditions/grappled.svg",
      // The actual activation for grapple depends on the many branches of the grapple maneuver.
      activation: {
        cost: 1,
        type: "special",
        unchained: {
          cost: 1,
          type: "special",
        },
      },
    },
    {
      _id: "overrun",
      img: "icons/svg/upgrade.svg",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "reposition",
      img: "systems/pf1/icons/combat-maneuvers/reposition.svg",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "steal",
      img: "systems/pf1/icons/combat-maneuvers/steal.svg",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "sunder",
      img: "systems/pf1/icons/combat-maneuvers/sunder.svg",
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
    {
      _id: "trip",
      img: "icons/svg/falling.svg",
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
  ]);
}

/**
 * @type {CombatManeuvers}
 */
export let combatManeuvers;

/**
 * @experimental
 */
export class SkillAction extends SubAction {
  /** @inheritDoc */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      _id: new fields.StringField({
        required: true,
        blank: false,
        readonly: true,
        // Validating the format is `<skill>.<action>`
        validate: (value) => {
          const parts = value.split(".");
          if (parts.length !== 2) return false;
          const [skillId, actionId] = parts;
          if (!(skillId in pf1.config.skills)) return false;
          return /^\w+$/.test(actionId);
        },
      }),
      name: new fields.StringField({
        required: false,
        localize: true,
        initial: (data) => `PF1.SkillActions.${data._id}.Label`,
      }),
    };
  }

  prepareData() {
    super.prepareData();

    const [skillId, actionId] = this._id.split(".");

    Object.defineProperties(this, {
      skillId: {
        value: skillId,
        enumerable: false,
        writable: false,
        configurable: true,
      },
      actionId: {
        value: actionId,
        enumerable: false,
        writable: false,
        configurable: true,
      },
    });
  }

  /** @inheritDoc */
  get selectId() {
    return this.actionId;
  }
}

/**
 * The singleton registry of Skills sub-actions.
 *
 * At runtime this registry is accessible as `pf1.registry.skillActions`.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @type {Registry<SkillAction>}
 */
export class SkillActions extends Registry {
  /** @inheritDoc */
  static model = SkillAction;

  /**
   * Get the sub-actions associated to a skill.
   *
   * @param {string} skillId - The skill to which these actions are associated.
   * @returns {Record<string, SkillAction>} The sub-actions associated to the skill or the action if specified.
   */
  getSkill(skillId) {
    /** @type {SkillAction[]} */
    const sklActions = this.filter((/** @type {SkillAction} */ action) => action.skillId === skillId);
    return Object.fromEntries(sklActions.map((action) => [action.actionId, action]));
  }

  /**
   * Set of default actions associated to each knowledge skill.
   *
   * @internal
   */
  static _knowledgeDefaultData = /** @type {const} */ [
    {
      _id: "answerEasy",
      name: "PF1.SkillActions.knowledge.answerEasy.Label",
      baseDC: 10,
    },
    {
      _id: "answerBasic",
      name: "PF1.SkillActions.knowledge.answerBasic.Label",
      baseDC: 15,
    },
    {
      _id: "answerTough",
      name: "PF1.SkillActions.knowledge.answerTough.Label",
      baseDC: 20,
    },
    {
      _id: "identifyMonster",
      name: "PF1.SkillActions.knowledge.identifyMonster.Label",
    },
    {
      _id: "library",
      name: "PF1.SkillActions.knowledge.library.Label",
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
  ];

  /**
   * Since all knowledge have these base actions, we create a default data for them.
   *
   * @param {string} skillId - The skill to which these actions are associated.
   * @returns {pf1.registry.SkillAction[]} The default data generated for the knowledge skill.
   */
  static createKnowledgeDefaultData(skillId) {
    return this._knowledgeDefaultData.map((data) => ({ ...data, _id: `${skillId}.${data._id}`, action: skillId }));
  }

  /** @inheritDoc */
  static _defaultData = /** @type {pf1.registry.SkillAction[]} */ ([
    {
      _id: "acr.roughTerrain",
    },
    {
      _id: "acr.catchFall",
    },
    {
      _id: "acr.passThreatened",
    },
    {
      _id: "acr.passThrough",
    },
    {
      _id: "acr.longJump",
    },
    {
      _id: "acr.highJump",
    },
    {
      _id: "acr.deliberateFall",
      baseDC: 15,
    },
    {
      _id: "apr.itemValue",
      baseDC: 20,
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "apr.mostValuable",
      baseDC: 20,
      activation: {
        cost: 1,
        type: "full",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    {
      _id: "blf.fool",
      activation: {
        cost: 1,
        type: "round",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    {
      _id: "blf.feint",
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "blf.simpleMessage",
      baseDC: 15,
    },
    {
      _id: "blf.complexMessage",
      baseDC: 20,
    },
    {
      _id: "clm.fabricateHolds",
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    {
      _id: "clm.catchFall",
    },
    {
      _id: "clm.catchOther",
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
    {
      _id: "dip.changeAttitude",
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    {
      _id: "dip.makeRequest",
      activation: {
        cost: 1,
        type: "round",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    {
      _id: "dip.gatherKnowledge",
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    {
      _id: "dev.rig",
      baseDC: 10,
      activation: {
        cost: 1,
        type: "round",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    {
      _id: "dis.create",
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    {
      _id: "esc.ropes",
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    {
      _id: "esc.tightSpace",
      baseDC: 30,
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    {
      _id: "esc.grappler",
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "fly.slow",
      baseDC: 10,
    },
    {
      _id: "fly.hover",
      baseDC: 15,
    },
    {
      _id: "fly.turn45",
      baseDC: 15,
    },
    {
      _id: "fly.turn180",
      baseDC: 20,
    },
    {
      _id: "fly.fly45",
      baseDC: 20,
    },
    {
      _id: "fly.attacked",
      baseDC: 10,
    },
    {
      _id: "fly.collision",
      baseDC: 25,
    },
    {
      _id: "fly.softFall",
      baseDC: 10,
    },
    {
      _id: "han.command",
      baseDC: 10,
      activation: {
        cost: 1,
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    {
      _id: "han.push",
      baseDC: 15,
      activation: {
        cost: 1,
        type: "full",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    {
      _id: "han.teachTrick",
    },
    {
      _id: "han.train",
    },
    {
      _id: "han.rearWild",
    },
    {
      _id: "hea.firstAid",
      baseDC: 15,
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "hea.longTerm",
      baseDC: 15,
      activation: {
        cost: 8,
        type: "hour",
        unchained: {
          cost: 8,
          type: "hour",
        },
      },
    },
    {
      _id: "hea.spikes",
      baseDC: 15,
      activation: {
        cost: 10,
        type: "minute",
        unchained: {
          cost: 10,
          type: "minute",
        },
      },
    },
    {
      _id: "hea.deadly",
      baseDC: 20,
      activation: {
        cost: 1,
        type: "hour",
        unchained: {
          cost: 1,
          type: "hour",
        },
      },
    },
    {
      _id: "hea.poison",
    },
    {
      _id: "hea.disease",
    },
    {
      _id: "int.force",
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    {
      _id: "int.demoralize",
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    ...this.createKnowledgeDefaultData("kar"),
    {
      _id: "kar.identifyAura",
    },
    {
      _id: "kar.identifySpell",
    },
    {
      _id: "kar.material",
    },
    {
      _id: "kar.identifyTargeted",
    },
    {
      _id: "kar.spellMaterial",
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kdu"),
    {
      _id: "kdu.hazard",
    },
    {
      _id: "kdu.material",
      baseDC: 10,
    },
    {
      _id: "kdu.slope",
      baseDC: 15,
    },
    {
      _id: "kdu.depth",
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("ken"),
    {
      _id: "ken.hazard",
      baseDC: 10,
    },
    {
      _id: "ken.style",
      baseDC: 20,
    },
    {
      _id: "ken.weakness",
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kge"),
    {
      _id: "kge.ethnicity",
      baseDC: 10,
    },
    {
      _id: "kge.region",
      baseDC: 15,
    },
    {
      _id: "kge.nearest",
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("khi"),
    {
      _id: "khi.date",
      baseDC: 15,
    },
    ...this.createKnowledgeDefaultData("klo"),
    {
      _id: "klo.localKnowledge",
      baseDC: 10,
    },
    {
      _id: "klo.commonRumor",
      baseDC: 15,
    },
    {
      _id: "klo.secret",
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kna"),
    {
      _id: "kna.hazard",
    },
    ...this.createKnowledgeDefaultData("kno"),
    {
      _id: "kno.rulers",
      baseDC: 10,
    },
    {
      _id: "kno.etiquette",
      baseDC: 15,
    },
    {
      _id: "kno.succession",
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kpl"),
    {
      _id: "kpl.identifyCurrent",
      baseDC: 15,
    },
    {
      _id: "kpl.creatureOrigin",
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kre"),
    {
      _id: "lin.decipher",
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    {
      _id: "lin.createForgery",
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    {
      _id: "lin.detectForgery",
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    ...this.createKnowledgeDefaultData("lor"),
    {
      _id: "per.search",
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    {
      _id: "per.tastePotion",
    },
    {
      _id: "prf.earnIncome",
    },
    {
      _id: "pro.earnIncome",
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    {
      _id: "pro.answerBasic",
      baseDC: 10,
    },
    {
      _id: "pro.answerComplex",
      baseDC: 15,
    },
    {
      _id: "rid.kneeGuiding",
      baseDC: 5,
    },
    {
      _id: "rid.staySaddle",
      baseDC: 5,
    },
    {
      _id: "rid.attack",
      baseDC: 10,
    },
    {
      _id: "rid.cover",
      baseDC: 15,
    },
    {
      _id: "rid.softFall",
      baseDC: 15,
    },
    {
      _id: "rid.leap",
      baseDC: 15,
    },
    {
      _id: "rid.spurMount",
      baseDC: 15,
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    {
      _id: "rid.battleControl",
      baseDC: 20,
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    {
      _id: "rid.fastMount",
      baseDC: 20,
      activation: {
        type: "free",
        unchained: {
          type: "free",
        },
      },
    },
    {
      _id: "sen.hunch",
      baseDC: 20,
    },
    {
      _id: "sen.senseEnchantment",
    },
    {
      _id: "sen.discernMessage",
    },
    {
      _id: "slt.palmObject",
      baseDC: 10,
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "slt.hideObject",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "slt.steal",
      baseDC: 20,
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    {
      _id: "slt.entertain",
    },
    {
      _id: "spl.identifySpell",
    },
    {
      _id: "spl.learnSpell",
    },
    {
      _id: "spl.prepareBorrowed",
    },
    {
      _id: "spl.identifyProperties",
    },
    {
      _id: "spl.decipherScroll",
    },
    {
      _id: "spl.craft",
    },
    {
      _id: "ste.sniping",
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    {
      _id: "ste.diversion",
    },
    {
      _id: "sur.subsist",
      baseDC: 10,
    },
    {
      _id: "sur.resistWeather",
      baseDC: 15,
    },
    {
      _id: "sur.wayfind",
      baseDC: 15,
    },
    {
      _id: "sur.avoidHazard",
      baseDC: 15,
    },
    {
      _id: "sur.predictWeather",
      baseDC: 15,
    },
    {
      _id: "sur.track",
      activation: {
        cost: 1,
        type: "full",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    {
      _id: "umd.activateBlindly",
      baseDC: 25,
    },
    {
      _id: "umd.decipherSpell",
    },
    {
      _id: "umd.useScroll",
    },
    {
      _id: "umd.useTrigger",
      baseDC: 20,
    },
    {
      _id: "umd.emulateClass",
      baseDC: 20,
    },
    {
      _id: "umd.emulateAbility",
    },
    {
      _id: "umd.emulateRace",
      baseDC: 25,
    },
    {
      _id: "umd.emulateAlignment",
      baseDC: 30,
    },
  ]);
}

/**
 * @type {SkillActions}
 */
export let skillActions;

export class ConcentrationAction extends SubAction {
  /** @inheritDoc */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      name: new fields.StringField({
        required: false,
        localize: true,
        initial: (data) => `PF1.Concentration.Check.${data._id}.Label`,
      }),
    };
  }
}

/**
 * The singleton registry of concentration checks.
 *
 * At runtime this registry is accessible as {@link pf1.registry.concentration}.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @augments {Registry<SubAction>}
 * @type {Registry<SubAction>}
 */
export class Concentration extends Registry {
  /** @inheritDoc */
  static model = ConcentrationAction;

  static _defaultData = /** @type {pf1.registry.ConcentrationAction[]} */ ([
    { _id: "damage", baseDC: "15[Base] + @sl[Spell Level] + @damage[Damage]" },
    { _id: "spell" },
    { _id: "grappled" },
    { _id: "motion" },
    { _id: "weather" },
    { _id: "defensive", baseDC: "15[Base] + @sl[Spell Level] * 2" },
    { _id: "entangled", baseDC: "15[Base] + @sl[Spell Level]" },
  ]);
}

/**
 * @type {Concentration}
 */
export let concentration;
