import { Registry } from "../base-registry.mjs";
import { SubAction } from "./subaction.mjs";

/**
 * Action data model for concentration
 *
 * @hideconstructor
 */
export class ConcentrationAction extends SubAction {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      name: new fields.StringField({
        required: false,
        localize: true,
        initial: (data) => `PF1.Concentration.Actions.${data._id}.Label`,
      }),
    };
  }
}

/**
 * The singleton registry of concentration checks.
 *
 * At runtime this registry is accessible as {@link pf1.registry.actions.concentration}.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @type {Registry<SubAction>}
 */
export class Concentration extends Registry {
  /** @inheritDoc */
  static model = ConcentrationAction;

  /**
   * @inheritDoc
   * @hidden
   */
  static _defaultData = /** @type {const} */ ({
    damage: {
      // PF1e CRB p. 206 (RE-010 fix): Injury concentration DC is 10 + damage + SL (not 15 + SL + damage)
      baseDC: "10[Base] + @sl[Spell Level] + @damage[Damage]",
    },
    spell: {},
    grappled: {},
    motion: {},
    weather: {},
    defensive: {
      baseDC: "15[Base] + @sl[Spell Level] * 2",
    },
    entangled: {
      baseDC: "15[Base] + @sl[Spell Level]",
    },
  });
}

/**
 * @type {Concentration}
 */
export let concentration;
