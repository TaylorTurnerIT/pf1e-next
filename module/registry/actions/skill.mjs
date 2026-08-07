import { Registry } from "../base-registry.mjs";
import { SubAction } from "./subaction.mjs";

/**
 * Action data model for skills
 *
 * @experimental
 * @hideconstructor
 */
export class SkillAction extends SubAction {
  /**
   * @override
   * @hidden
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
  static _knowledgeDefaultData = /** @type {const} */ ({
    answerEasy: {
      name: "PF1.SkillActions.knowledge.answerEasy.Label",
      baseDC: 10,
    },
    answerBasic: {
      name: "PF1.SkillActions.knowledge.answerBasic.Label",
      baseDC: 15,
    },
    answerTough: {
      name: "PF1.SkillActions.knowledge.answerTough.Label",
      baseDC: 20,
    },
    identifyMonster: {
      name: "PF1.SkillActions.knowledge.identifyMonster.Label",
    },
    library: {
      name: "PF1.SkillActions.knowledge.library.Label",
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
  });

  /**
   * Since all knowledge have these base actions, we create a default data for them.
   *
   * @param {string} skillId - The skill to which these actions are associated.
   * @returns {pf1.registry.actions.SkillAction[]} The default data generated for the knowledge skill.
   */
  static createKnowledgeDefaultData(skillId) {
    const actions = {};

    for (const [id, data] of Object.entries(this._knowledgeDefaultData)) {
      actions[`${skillId}.${id}`] = { ...data, action: skillId };
    }

    return actions;
  }

  /**
   * @inheritDoc
   * @hidden
   */
  static _defaultData = /** @type {const} */ ({
    "acr.roughTerrain": {},
    "acr.catchFall": {},
    "acr.passThreatened": {},
    "acr.passThrough": {},
    "acr.longJump": {},
    "acr.highJump": {},
    "acr.deliberateFall": {
      baseDC: 15,
    },
    "apr.itemValue": {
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
    "apr.mostValuable": {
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
    "blf.fool": {
      activation: {
        cost: 1,
        type: "round",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    "blf.feint": {
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "blf.simpleMessage": {
      baseDC: 15,
    },
    "blf.complexMessage": {
      baseDC: 20,
    },
    "clm.fabricateHolds": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "clm.catchFall": {},
    "clm.catchOther": {
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
    "dip.changeAttitude": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "dip.makeRequest": {
      activation: {
        cost: 1,
        type: "round",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    "dip.gatherKnowledge": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "dev.rig": {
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
    "dis.create": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "esc.ropes": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "esc.tightSpace": {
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
    "esc.grappler": {
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "fly.slow": {
      baseDC: 10,
    },
    "fly.hover": {
      baseDC: 15,
    },
    "fly.turn45": {
      baseDC: 15,
    },
    "fly.turn180": {
      baseDC: 20,
    },
    "fly.fly45": {
      baseDC: 20,
    },
    "fly.attacked": {
      baseDC: 10,
    },
    "fly.collision": {
      baseDC: 25,
    },
    "fly.softFall": {
      baseDC: 10,
    },
    "han.command": {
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
    "han.push": {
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
    "han.teachTrick": {},
    "han.train": {},
    "han.rearWild": {},
    "hea.firstAid": {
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
    "hea.longTerm": {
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
    "hea.spikes": {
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
    "hea.deadly": {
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
    "hea.poison": {},
    "hea.disease": {},
    "int.force": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "int.demoralize": {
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
    "kar.identifyAura": {},
    "kar.identifySpell": {},
    "kar.material": {},
    "kar.identifyTargeted": {},
    "kar.spellMaterial": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kdu"),
    "kdu.hazard": {},
    "kdu.material": {
      baseDC: 10,
    },
    "kdu.slope": {
      baseDC: 15,
    },
    "kdu.depth": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("ken"),
    "ken.hazard": {
      baseDC: 10,
    },
    "ken.style": {
      baseDC: 20,
    },
    "ken.weakness": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kge"),
    "kge.ethnicity": {
      baseDC: 10,
    },
    "kge.region": {
      baseDC: 15,
    },
    "kge.nearest": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("khi"),
    "khi.date": {
      baseDC: 15,
    },
    ...this.createKnowledgeDefaultData("klo"),
    "klo.localKnowledge": {
      baseDC: 10,
    },
    "klo.commonRumor": {
      baseDC: 15,
    },
    "klo.secret": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kna"),
    "kna.hazard": {},
    ...this.createKnowledgeDefaultData("kno"),
    "kno.rulers": {
      baseDC: 10,
    },
    "kno.etiquette": {
      baseDC: 15,
    },
    "kno.succession": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kpl"),
    "kpl.identifyCurrent": {
      baseDC: 15,
    },
    "kpl.creatureOrigin": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("kre"),
    "lin.decipher": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "lin.createForgery": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "lin.detectForgery": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    ...this.createKnowledgeDefaultData("lor"),
    "per.search": {
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "per.tastePotion": {},
    "prf.earnIncome": {},
    "pro.earnIncome": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "pro.answerBasic": {
      baseDC: 10,
    },
    "pro.answerComplex": {
      baseDC: 15,
    },
    "rid.kneeGuiding": {
      baseDC: 5,
    },
    "rid.staySaddle": {
      baseDC: 5,
    },
    "rid.attack": {
      baseDC: 10,
    },
    "rid.cover": {
      baseDC: 15,
    },
    "rid.softFall": {
      baseDC: 15,
    },
    "rid.leap": {
      baseDC: 15,
    },
    "rid.spurMount": {
      baseDC: 15,
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "rid.battleControl": {
      baseDC: 20,
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "rid.fastMount": {
      baseDC: 20,
      activation: {
        type: "free",
        unchained: {
          type: "free",
        },
      },
    },
    "sen.hunch": {
      baseDC: 20,
    },
    "sen.senseEnchantment": {},
    "sen.discernMessage": {},
    "slt.palmObject": {
      baseDC: 10,
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "slt.hideObject": {
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "slt.steal": {
      baseDC: 20,
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "slt.entertain": {},
    "spl.identifySpell": {},
    "spl.learnSpell": {},
    "spl.prepareBorrowed": {},
    "spl.identifyProperties": {},
    "spl.decipherScroll": {},
    "spl.craft": {},
    "ste.sniping": {
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "ste.diversion": {},
    "sur.subsist": {
      baseDC: 10,
    },
    "sur.resistWeather": {
      baseDC: 15,
    },
    "sur.wayfind": {
      baseDC: 15,
    },
    "sur.avoidHazard": {
      baseDC: 15,
    },
    "sur.predictWeather": {
      baseDC: 15,
    },
    "sur.track": {
      activation: {
        cost: 1,
        type: "full",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    "umd.activateBlindly": {
      baseDC: 25,
    },
    "umd.decipherSpell": {},
    "umd.useScroll": {},
    "umd.useTrigger": {
      baseDC: 20,
    },
    "umd.emulateClass": {
      baseDC: 20,
    },
    "umd.emulateAbility": {},
    "umd.emulateRace": {
      baseDC: 25,
    },
    "umd.emulateAlignment": {
      baseDC: 30,
    },
  });
}

/**
 * @type {Skill}
 */
export let skill;
