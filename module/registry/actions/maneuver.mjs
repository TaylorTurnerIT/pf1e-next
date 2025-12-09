import { Registry } from "../base-registry.mjs";
import { SubAction } from "./subaction.mjs";

/**
 * @hideconstructor
 */
export class CombatManeuver extends SubAction {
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
        initial: (data) => `PF1.CombatManeuvers.${data._id}`,
      }),
    };
  }
}

/**
 * The singleton registry of combat maneuvers sub-actions.
 *
 * At runtime this registry is accessible as {@link pf1.registry.actions.maneuver}.
 *
 * @see {@link Registry}
 * @see {@link SubAction}
 * @extends {Registry<SubAction>}
 * @type {Registry<SubAction>}
 */
export class CombatManeuvers extends Registry {
  /** @inheritDoc */
  static model = CombatManeuver;

  /** @inheritDoc */
  static _defaultData = /** @type {pf1.registry.actions.CombatManeuver[]} */ ([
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
export let maneuver;
