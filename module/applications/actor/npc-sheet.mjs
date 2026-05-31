import { BaseCharacterSheetPF } from "./abstract/base-character-sheet.mjs";

/**
 * A sheet for `npc` type actors.
 *
 * @hideconstructor
 */
export class NPCSheetPF extends BaseCharacterSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/actors/npc-sheet.hbs",
    "systems/pf1/templates/actors/limited-sheet.hbs",
  ];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.NPC",
    types: ["npc"],
    makeDefault: true,
  };

  /**
   * @override
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    classes: ["npc"],
    position: {
      width: 800,
      height: 840,
    },
  };

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    main: {
      ...super.PARTS.main,
      template: "systems/pf1/templates/actors/npc-sheet.hbs",
    },
  };

  /**
   * @override
   * @hidden
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    if (this.actor.limited) {
      parts.main.template = "systems/pf1/templates/actors/limited-sheet.hbs";
    }

    return parts;
  }

  /* --- RENDERING --- */

  /** @inheritDoc */
  get inCharacterGeneration() {
    return false;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    // Challenge Rating
    context.labels.cr = pf1.utils.CR.fromNumber(this.actor.system.details?.cr?.total ?? 0);

    // User edited values
    context.userValues = {
      cr: pf1.utils.CR.fromStep(this.actor.system.details?.cr?.offset ?? 0),
    };

    context.levelUp = true;

    return context;
  }

  /* --- OVERRIDES --- */

  /** @inheritDoc */
  _preCommitSpanTextValue(name, value, str, el) {
    switch (name) {
      case "system.details.cr.offset": {
        // Convert user input into CR steps
        const cr = pf1.utils.CR.fromString(str);
        const step = pf1.utils.CR.getStep(cr);
        return step;
      }
    }

    return super._preCommitSpanTextValue(name, value, str, el);
  }
}
