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
          const actionId = parts.pop();
          const skillId = parts.join(".");
          return /^\w+$/i.test(actionId) && /^[a-zA-Z]+(\.[a-zA-Z]+)?$/.test(skillId);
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

    const parts = this._id.split(".");
    const actionId = parts.pop();
    const skillId = parts.join(".");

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
   * @returns {Record<string, SkillAction> | null} The sub-actions associated to the skill or the action if specified.
   */
  getSkill(skillId) {
    const mainId = skillId.split(".", 1)[0];
    const ids = new Set([mainId, skillId]);

    /** @type {SkillAction[]} */
    const sklActions = this.filter((/** @type {SkillAction} */ action) => ids.has(action.skillId));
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
    "acrobatics.roughTerrain": {},
    "acrobatics.catchFall": {},
    "acrobatics.passThreatened": {},
    "acrobatics.passThrough": {},
    "acrobatics.longJump": {},
    "acrobatics.highJump": {},
    "acrobatics.deliberateFall": {
      baseDC: 15,
    },
    "appraise.itemValue": {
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
    "appraise.mostValuable": {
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
    "bluff.fool": {
      activation: {
        cost: 1,
        type: "round",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    "bluff.feint": {
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "bluff.simpleMessage": {
      baseDC: 15,
    },
    "bluff.complexMessage": {
      baseDC: 20,
    },
    "climb.fabricateHolds": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "climb.catchFall": {},
    "climb.catchOther": {
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
    "diplomacy.changeAttitude": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "diplomacy.makeRequest": {
      activation: {
        cost: 1,
        type: "round",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    "diplomacy.gatherKnowledge": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "disableDevice.rig": {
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
    "disguise.create": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "escapeArtist.ropes": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "escapeArtist.tightSpace": {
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
    "escapeArtist.grappler": {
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
    "handleAnimal.command": {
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
    "handleAnimal.push": {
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
    "handleAnimal.teachTrick": {},
    "handleAnimal.train": {},
    "handleAnimal.rearWild": {},
    "heal.firstAid": {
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
    "heal.longTerm": {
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
    "heal.spikes": {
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
    "heal.deadly": {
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
    "heal.poison": {},
    "heal.disease": {},
    "intimidate.force": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "intimidate.demoralize": {
      activation: {
        cost: 1,
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    ...this.createKnowledgeDefaultData("knowledge.arcana"),
    "knowledge.arcana.identifyAura": {},
    "knowledge.arcana.identifySpell": {},
    "knowledge.arcana.material": {},
    "knowledge.arcana.identifyTargeted": {},
    "knowledge.arcana.spellMaterial": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("knowledge.dungeoneering"),
    "knowledge.dungeoneering.hazard": {},
    "knowledge.dungeoneering.material": {
      baseDC: 10,
    },
    "knowledge.dungeoneering.slope": {
      baseDC: 15,
    },
    "knowledge.dungeoneering.depth": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("knowledge.engineering"),
    "knowledge.engineering.hazard": {
      baseDC: 10,
    },
    "knowledge.engineering.style": {
      baseDC: 20,
    },
    "knowledge.engineering.weakness": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("knowledge.geography"),
    "knowledge.geography.ethnicity": {
      baseDC: 10,
    },
    "knowledge.geography.region": {
      baseDC: 15,
    },
    "knowledge.geography.nearest": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("knowledge.history"),
    "knowledge.history.date": {
      baseDC: 15,
    },
    ...this.createKnowledgeDefaultData("knowledge.local"),
    "knowledge.local.localKnowledge": {
      baseDC: 10,
    },
    "knowledge.local.commonRumor": {
      baseDC: 15,
    },
    "knowledge.local.secret": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("knowledge.arcana"),
    "knowledge.arcana.hazard": {},
    ...this.createKnowledgeDefaultData("knowledge.nature"),
    ...this.createKnowledgeDefaultData("knowledge.nobility"),
    "knowledge.nobility.rulers": {
      baseDC: 10,
    },
    "knowledge.nobility.etiquette": {
      baseDC: 15,
    },
    "knowledge.nobility.succession": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("knowledge.planes"),
    "knowledge.planes.identifyCurrent": {
      baseDC: 15,
    },
    "knowledge.planes.creatureOrigin": {
      baseDC: 20,
    },
    ...this.createKnowledgeDefaultData("knowledge.religion"),
    "linguistics.decipher": {
      activation: {
        cost: 1,
        type: "minute",
        unchained: {
          cost: 1,
          type: "minute",
        },
      },
    },
    "linguistics.createForgery": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "linguistics.detectForgery": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    ...this.createKnowledgeDefaultData("lore"),
    "perception.search": {
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "perception.tastePotion": {},
    "perform.earnIncome": {},
    "profession.earnIncome": {
      activation: {
        type: "special",
        unchained: {
          type: "special",
        },
      },
    },
    "profession.answerBasic": {
      baseDC: 10,
    },
    "profession.answerComplex": {
      baseDC: 15,
    },
    "ride.kneeGuiding": {
      baseDC: 5,
    },
    "ride.staySaddle": {
      baseDC: 5,
    },
    "ride.attack": {
      baseDC: 10,
    },
    "ride.cover": {
      baseDC: 15,
    },
    "ride.softFall": {
      baseDC: 15,
    },
    "ride.leap": {
      baseDC: 15,
    },
    "ride.spurMount": {
      baseDC: 15,
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "ride.battleControl": {
      baseDC: 20,
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "ride.fastMount": {
      baseDC: 20,
      activation: {
        type: "free",
        unchained: {
          type: "free",
        },
      },
    },
    "senseMotive.hunch": {
      baseDC: 20,
    },
    "senseMotive.senseEnchantment": {},
    "senseMotive.discernMessage": {},
    "sleightOfHand.palmObject": {
      baseDC: 10,
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "sleightOfHand.hideObject": {
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "sleightOfHand.steal": {
      baseDC: 20,
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    "sleightOfHand.entertain": {},
    "spellcraft.identifySpell": {},
    "spellcraft.learnSpell": {},
    "spellcraft.prepareBorrowed": {},
    "spellcraft.identifyProperties": {},
    "spellcraft.decipherScroll": {},
    "spellcraft.craft": {},
    "stealth.sniping": {
      activation: {
        type: "move",
        unchained: {
          cost: 1,
          type: "action",
        },
      },
    },
    "stealth.diversion": {},
    "survival.subsist": {
      baseDC: 10,
    },
    "survival.resistWeather": {
      baseDC: 15,
    },
    "survival.wayfind": {
      baseDC: 15,
    },
    "survival.avoidHazard": {
      baseDC: 15,
    },
    "survival.predictWeather": {
      baseDC: 15,
    },
    "survival.track": {
      activation: {
        cost: 1,
        type: "full",
        unchained: {
          cost: 3,
          type: "action",
        },
      },
    },
    "useMagicDevice.activateBlindly": {
      baseDC: 25,
    },
    "useMagicDevice.decipherSpell": {},
    "useMagicDevice.useScroll": {},
    "useMagicDevice.useTrigger": {
      baseDC: 20,
    },
    "useMagicDevice.emulateClass": {
      baseDC: 20,
    },
    "useMagicDevice.emulateAbility": {},
    "useMagicDevice.emulateRace": {
      baseDC: 25,
    },
    "useMagicDevice.emulateAlignment": {
      baseDC: 30,
    },
  });
}

/**
 * @type {Skill}
 */
export let skill;
