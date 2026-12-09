import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * A sheet `trap` type actors.
 *
 * @hideconstructor
 */
export class TrapSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1-next/templates/actors/limited-sheet.hbs"];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.Trap",
    types: ["trap"],
    makeDefault: true,
  };

  /**
   * @override
   * @hidden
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
    main: {
      root: true,
      template: "systems/pf1-next/templates/actors/trap-sheet.hbs",
    },
    header: {
      template: "systems/pf1-next/templates/actors/trap/trap-header.hbs",
    },
    summary: {
      template: "systems/pf1-next/templates/actors/trap/trap-summary.hbs",
      templates: ["systems/pf1-next/templates/actors/parts/actor-actions.hbs"],
      scrollable: [""],
    },
    notes: {
      template: "systems/pf1-next/templates/actors/trap/trap-notes.hbs",
      scrollable: [""],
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
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderParts(options) {
    if (this.limited) {
      return {
        limited: {
          // TODO: Custom limited sheet
          template: "systems/pf1-next/templates/actors/limited-sheet.hbs",
        },
      };
    }

    return super._configureRenderParts(options);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderOptions(options) {
    if (this.limited) {
      options.position ??= {};
      Object.assign(options.position, {
        width: 480,
        height: "auto",
      });
    }

    return super._configureRenderOptions(options);
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.hasHD = false;

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    switch (partId) {
      case "summary":
        await this._prepareSummary(context, options);
        break;
      case "notes": {
        const notes = context.system.notes;
        if (notes) {
          const enrichHTMLOptions = {
            secrets: this.document.isOwner,
            rollData: context.rollData,
            relativeTo: this.actor,
            evaluate: false,
          };
          context.notesHTML = await CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions);
        }
        else {
          const noDesc = "<p class='placeholder'>" + _loc("PF1.NoNotes") + "</p>";
          context.notesHTML = noDesc;
        }
        break;
      }
    }

    return context;
  }

  /**
   * @protected
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  async _prepareSummary(context, options) {
    const system = this.actor.system;

    context.perception = system.getPerceptionModifier();
    // Challenge Rating
    context.labels ??= {};
    context.labels.cr = pf1.utils.CR.fromNumber(system.cr.total);

    // Trigger Types
    context.trapTypes = { ...pf1.config.traps.types };
    if (system.type && !(system.type in pf1.config.traps.types)) {
      context.trapTypes[system.type] = system.type;
    }

    // User edited values
    context.userValues ??= {};
    context.userValues.cr = pf1.utils.CR.fromStep(system.cr.offset);

    // Trigger info
    if (["proximity", "visual", "timed"].includes(system.trigger.type)) {
      context.hasTriggerRange = true;

      if (system.trigger.type === "timed") context.hasTriggerTime = true;
    }
    context.hasPerceptionTrigger = ["electricEyes", "genetic", "sound", "visual"].includes(system.trigger.type);

    context.hasDurationFormula = !["", undefined, "inst", "perm", "seeText"].includes(system.duration.units);
    context.hasResetFormula = ["automatic", "spec"].includes(system.reset.units);

    const effect = system.effect;
    if (effect) {
      const enrichHTMLOptions = {
        secrets: this.document.isOwner,
        rollData: context.rollData,
        relativeTo: this.actor,
        evaluate: false,
      };

      context.effectHTML = await CONFIG.ux.TextEditor.enrichHTML(effect, enrichHTMLOptions);
    }
    else {
      const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
      context.effectHTML = noDesc;
    }

    this._prepareAttacks(context);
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
   * @override
   * @protected
   * @param {string} fullId - Target ID
   * @param {object} context - Context object to store data into
   * @throws {Error} - If provided ID is invalid.
   * @returns {Promise<void>}
   */
  async _getTooltipContext(fullId, context) {
    const actor = this.actor;

    // Lazy roll data
    const lazy = {
      get rollData() {
        this._cache ??= actor.getRollData();
        return this._cache;
      },
    };

    const details = [];
    const paths = [];
    const sources = [];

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

    context.details = details;
    context.paths = paths;
    context.sources = sources;
  }

  /**
   * Roll Perception
   *
   * @private
   * @this {TrapSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onRollPerception(event, target) {
    this.actor.system.rollPerception({ token: this.activeToken });
  }

  /**
   * Organize and classify Owned Items - We just need attacks
   *
   * @override
   * @private
   * @param {Awaited<ReturnType<typeof this._preparePartContext>>} context The rendering context
   */
  _prepareAttacks(context) {
    const attacks = context.items.filter((i) => i.type === "attack");

    const attackSections = Object.values(pf1.config.sheetSections.combatlite)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of attacks) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
      else {
        console.warn("Could not find a sheet section for", i.name);
      }
    }

    context.attacks = attackSections;
  }

  /**
   * @override
   * @hidden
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

  /***
   * @override
   * @hidden
   * @category Foundry API
   */
  _onDropDocument(event, doc) {
    if (doc.documentName !== "Item") throw new Error(`Invalid drop document type: ${doc.documentName}`);

    if (doc.type !== "attack") throw new Error(`Invalid drop Item type: ${doc.type}`);

    return super._onDropDocument(event, doc);
  }
}
