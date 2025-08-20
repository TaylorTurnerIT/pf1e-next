import { ActorSheetPF } from "./actor-sheet.mjs";

/**
 * NPC Sheet
 *
 * An Actor sheet for NPC type characters in the game system.
 * Extends the base ActorSheetPF class.
 *
 * @type {ActorSheetPF}
 */
export class ActorSheetPFNPC extends ActorSheetPF {
  /**
   * Define default rendering options for the NPC sheet
   *
   * @returns {object}
   */
  static get defaultOptions() {
    const options = super.defaultOptions;
    return { ...options, classes: [...options.classes, "npc"], width: 800, height: 840 };
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /**
   * Get the correct HTML template path to use for rendering this particular sheet
   *
   * @type {string}
   */
  get template() {
    if (!game.user.isGM && this.actor.limited) return "systems/pf1/templates/actors/limited-sheet.hbs";
    return "systems/pf1/templates/actors/npc-sheet.hbs";
  }

  /* -------------------------------------------- */

  /**
   * Add some extra data when rendering the sheet to reduce the amount of logic required within the template.
   */
  async getData() {
    const context = await super.getData();

    // Challenge Rating
    context.labels.cr = pf1.utils.CR.fromNumber(this.actor.system.details?.cr?.total ?? 0);

    // User edited values
    context.userValues = {
      cr: pf1.utils.CR.fromStep(this.actor.system.details?.cr?.offset ?? 0),
    };

    context.levelUp = true;

    return context;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _preCommitSpanTextValue(name, value, str) {
    switch (name) {
      case "system.details.cr.offset": {
        // Convert user input into CR steps
        const cr = pf1.utils.CR.fromString(str);
        const step = pf1.utils.CR.getStep(cr);
        return step;
      }
    }

    return super._preCommitSpanTextValue(name, value, str);
  }
}
