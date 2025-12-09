import { Registry } from "../base-registry.mjs";
import { SubAction } from "./subaction.mjs";

/**
 * @experimental
 * @hideconstructor
 */
export class SkillAction extends SubAction {
  /**
   * @hidden
   * @override
   */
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
 * At runtime this registry is accessible as {@link pf1.registry.actions.skill}.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @type {Registry<SkillAction>}
 */
export class Skill extends Registry {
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
   * @returns {pf1.registry.actions.SkillAction[]} The default data generated for the knowledge skill.
   */
  static createKnowledgeDefaultData(skillId) {
    return this._knowledgeDefaultData.map((data) => ({ ...data, _id: `${skillId}.${data._id}`, action: skillId }));
  }

  /** @inheritDoc */
  static _defaultData = /** @type {pf1.registry.actions.SkillAction[]} */ ([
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
 * @type {Skill}
 */
export let skill;
