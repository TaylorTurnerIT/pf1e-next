import { Registry } from "../base-registry.mjs";
import { SubAction } from "./subaction.mjs";

/**
 * @hideconstructor
 */
export class ConcentrationAction extends SubAction {
  /**
   * @hidden
   * @override
   */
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
 * At runtime this registry is accessible as {@link pf1.registry.actions.concentration}.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @extends {Registry<SubAction>}
 * @type {Registry<SubAction>}
 */
export class Concentration extends Registry {
  /** @inheritDoc */
  static model = ConcentrationAction;

  static _defaultData = /** @type {pf1.registry.actions.ConcentrationAction[]} */ ([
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
