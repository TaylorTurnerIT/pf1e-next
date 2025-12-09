import { Registry } from "../base-registry.mjs";
import { SubAction } from "./subaction.mjs";

/**
 * @hideconstructor
 */
export class AbilityAction extends SubAction {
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
 * At runtime this registry is accessible as {@link pf1.registry.actions.ability}.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @extends {Registry<SubAction>}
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
  static _defaultData = /** @type {pf1.registry.actions.AbilityAction[]} */ ([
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
export let ability;
