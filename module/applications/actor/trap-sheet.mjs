import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * A sheet `trap` type actors.
 *
 * @hideconstructor
 */
export class TrapSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = [
    "systems/pf1/templates/actors/trap-sheet.hbs",
    "systems/pf1/templates/actors/limited-sheet.hbs",
  ];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.Trap",
    types: ["trap"],
    makeDefault: true,
  };

  /**
   * @hidden
   * @override
   */
  static DEFAULT_OPTIONS = {
    classes: ["trap"],
    window: {
      icon: "fa-solid fa-skull",
    },
    position: {
      width: 600,
      height: 700,
    },
    tabs: [{ navSelector: "nav.tabs", contentSelector: "section.primary-body", initial: "summary", group: "primary" }],
    scrollY: [".tab.summary"],
    actions: {
      rollPerception: this._onRollPerception,
    },
  };

  static PARTS = {
    form: {
      root: true,
      scrollable: [".tab.summary"],
    },
  };

  static TABS = {
    primary: {
      initial: "summary",
      tabs: [
        { id: "summary", label: "PF1.Summary" },
        { id: "notes", label: "PF1.Notes" },
      ],
    },
  };

  /**
   * @hidden
   * @override
   */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);

    parts.form.template = "systems/pf1/templates/actors/trap-sheet.hbs";

    if (!game.user.isGM && this.actor.limited) {
      parts.form.template = "systems/pf1/templates/actors/limited-sheet.hbs";
    }

    return parts;
  }

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const isOwner = this.document.isOwner;

    const context = {
      ...(await super._prepareContext(options)),
      hasHD: false,
      perception: this.actor.getPerceptionModifier(),
    };

    // Trigger Types
    if (context.system.type in pf1.config.traps.types) {
      context.trapTypes = pf1.config.traps.types;
    } else {
      context.trapTypes = foundry.utils.mergeObject(
        { [`${context.system.type}`]: context.system.type },
        pf1.config.traps.types
      );
    }

    // Challenge Rating
    context.labels ??= {};
    context.labels.cr = pf1.utils.CR.fromNumber(context.system.cr.total);

    // User edited values
    // User edited values
    context.userValues ??= {};
    context.userValues.cr = pf1.utils.CR.fromStep(context.system.cr?.offset ?? 0);

    // Trigger info
    if (["proximity", "visual", "timed"].includes(context.system.trigger.type)) {
      context.hasTriggerRange = true;

      if (context.system.trigger.type === "timed") context.hasTriggerTime = true;
    }
    context.hasPerceptionTrigger = ["electricEyes", "genetic", "sound", "visual"].includes(context.system.trigger.type);

    // Enrich effects and notes
    const enrichHTMLOptions = {
      secrets: isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";

    const effect = context.system.effect;
    const pEffect = effect ? CONFIG.ux.TextEditor.enrichHTML(effect, enrichHTMLOptions) : Promise.resolve();
    pEffect.then((html) => {
      context.effectHTML = html || noDesc;
    });
    const notes = context.system.notes;
    const pNotes = notes ? CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions) : Promise.resolve();
    pNotes.then((html) => {
      context.notesHTML = html;
    });
    await Promise.all([pEffect, pNotes]);

    // The Actor and its Items
    context.actor = this.actor;
    context.token = this.token;
    context.items = this.document.items
      .map((item) => this._prepareItem(item))
      .sort((a, b) => (a.sort || 0) - (b.sort || 0));

    // Prepare owned items
    this._prepareItems(context);

    return context;
  }

  /** @inheritDoc */
  _preCommitSpanTextValue(name, value, str, el) {
    switch (name) {
      case "system.cr.offset": {
        // Convert user input into CR steps
        const cr = pf1.utils.CR.fromString(str);
        const step = pf1.utils.CR.getStep(cr);
        return step;
      }
    }

    return super._preCommitSpanTextValue(name, value, str, el);
  }

  /**
   * @protected
   * @param {string} fullId - Target ID
   * @param {object} context - Context object to store data into
   * @throws {Error} - If provided ID is invalid.
   * @override
   * @returns {Promise<void>}
   */
  async _getTooltipContext(fullId, context) {
    /** @type {pf1.documents.actor.ActorTrapPF} */
    const actor = this.actor;

    // Lazy roll data
    const lazy = {
      get rollData() {
        this._cache ??= actor.getRollData();
        return this._cache;
      },
    };

    let header, subHeader;
    const details = [];
    const paths = [];
    const sources = [];
    let notes;

    const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(fullId);
    const { id } = re?.groups ?? {};

    switch (id) {
      case "detect":
        paths.push({ path: "@perception", value: lazy.rollData.perception });
        break;
      case "disarm":
        paths.push({ path: "@disarm", value: lazy.rollData.disarm });
        break;
      default:
        return super._getTooltipContext(fullId, context);
    }

    context.header = header;
    context.subHeader = subHeader;
    context.details = details;
    context.paths = paths;
    context.sources = sources;
    context.notes = notes ?? [];
  }

  /**
   * Roll Perception
   *
   * @private
   * @this {ActorSheetPFTrap}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollPerception(event, target) {
    this.actor.rollPerception({ token: this.token });
  }

  /**
   * Organize and classify Owned Items - We just need attacks
   *
   * @param {object} context The rendering context
   * @private
   * @override
   */
  _prepareItems(context) {
    const attacks = context.items.filter((i) => i.type === "attack");

    const attackSections = Object.values(pf1.config.sheetSections.combatlite)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of attacks) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      } else {
        console.warn("Could not find a sheet section for", i.name);
      }
    }

    context.attacks = attackSections;
  }

  /**
   * @hidden
   * @override
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    // Convert distances back to backend imperial format
    if (formData.system.trigger.value && ["proximity", "visual"].includes(this.actor.system.trigger.type)) {
      const value = formData.system.trigger.value;
      if (Number.isFinite(value)) {
        formData.system.trigger.value = pf1.utils.getStandardDistance(value)[0];
      }
    }

    return formData;
  }

  /** @inheritDoc */
  _focusTabByItem(item) {
    // Only one tab exists for items
    this.changeTab("summary", "primary");
  }

  /** @inheritDoc */
  get inCharacterGeneration() {
    return false;
  }
}
