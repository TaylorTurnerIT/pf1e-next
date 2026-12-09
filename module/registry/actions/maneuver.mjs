import { Registry } from "../base-registry.mjs";
import { SubAction } from "./subaction.mjs";

/**
 * Action data model for maneuvers
 *
 * @hideconstructor
 */
export class CombatManeuver extends SubAction {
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
 * @type {Registry<SubAction>}
 */
export class CombatManeuvers extends Registry {
  /** @inheritDoc */
  static model = CombatManeuver;

  /**
   * @inheritDoc
   * @hidden
   */
  static _defaultData = /** @type {const} */ ({
    bullRush: {
      img: "systems/pf1-next/icons/combat-maneuvers/bull-rush.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.92oFHAyXxVZgb4V1",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    dirtyTrick: {
      img: "systems/pf1-next/icons/combat-maneuvers/dirty-trick.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.2lTrVmkxWufZ2E2m",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    disarm: {
      img: "systems/pf1-next/icons/combat-maneuvers/disarm.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.0W3VutMpsWFhIUfU",
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
    drag: {
      img: "icons/svg/thrust.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.IcIMO9K23ZLw8YZJ",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    grapple: {
      img: "systems/pf1-next/icons/conditions/grappled.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.I1StB58fdh0CLJPa",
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
    overrun: {
      img: "icons/svg/upgrade.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.x34laIDhRwY7DhI8",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    reposition: {
      img: "systems/pf1-next/icons/combat-maneuvers/reposition.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.aFq4Ad49H61pGk74",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    steal: {
      img: "systems/pf1-next/icons/combat-maneuvers/steal.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.DsQz3kgcZeHojuhL",
      activation: {
        type: "standard",
        unchained: {
          cost: 2,
          type: "action",
        },
      },
    },
    sunder: {
      img: "systems/pf1-next/icons/combat-maneuvers/sunder.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.6sDyt3zmanEvuyCf",
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
    trip: {
      img: "icons/svg/falling.svg",
      journal: "Compendium.pf1-next.rules.JournalEntry.pq1DpUWzXjWih8g2.JournalEntryPage.p5NNzUAbHlLmZs2G",
      activation: {
        type: "attack",
        unchained: {
          type: "attack",
        },
      },
    },
  });
}

/**
 * @type {CombatManeuvers}
 */
export let maneuver;
