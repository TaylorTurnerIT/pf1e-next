import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * A sheet for `haunt` actor type.
 *
 * @hideconstructor
 */
export class HauntSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1-next/templates/actors/limited-sheet.hbs"];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.Haunt",
    types: ["haunt"],
    makeDefault: true,
  };

  /**
   * Define default rendering options for the NPC sheet
   *
   * @hidden
   * @returns {object} The default rendering options
   */
  static DEFAULT_OPTIONS = {
    classes: ["haunt"],
    window: {
      icon: "fa-solid fa-ghost",
    },
    position: {
      width: 600,
      height: 660,
    },
  };

  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1-next/templates/actors/haunt-sheet.hbs",
      scrollable: [".tab.summary"],
    },
    header: {
      template: "systems/pf1-next/templates/actors/haunt/haunt-header.hbs",
    },
    summary: {
      template: "systems/pf1-next/templates/actors/haunt/haunt-summary.hbs",
      templates: ["systems/pf1-next/templates/actors/parts/actor-actions.hbs"],
      scrollable: [""],
    },
    notes: {
      template: "systems/pf1-next/templates/actors/haunt/haunt-notes.hbs",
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
    context.userValues = {};
    context.choices.templateTypes = pf1.utils.internal.getTemplateTypes();

    // Hide reset formula with certain reset units
    context.canHaveResetFormula = !["", undefined, "inst", "seeText", "spec", "perm"].includes(this.document.system.details.reset.units);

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
      case "header": {
        const auraStrength = context.rollData.auraStrength;
        if (auraStrength) {
          context.labels.auraStrength = pf1.config.auraStrengths[auraStrength];
        }
        break;
      }
      case "summary":
        await this._prepareSummary(context, options);
        break;
      case "notes": {
        const notes = context.system.details?.notes;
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
   * @param context
   * @param options
   */
  async _prepareSummary(context, options) {
    const system = this.actor.system;

    // User edited values
    context.userValues.cr = pf1.utils.CR.fromStep(system.details.cr.offset);

    context.labels.cr = pf1.utils.CR.fromNumber(system.details.cr.total);
    context.labels.alignment = context.config.alignments[system.details.alignment];

    // Prepare Templates
    const trait = context.system.templates;
    const values = [...trait.total];

    const pTemplates = values.map((t) =>
      context.config.hauntTemplates[t]
        ? CONFIG.ux.TextEditor.enrichHTML(`@UUID[${context.config.hauntTemplates[t].uuid}]`)
        : CONFIG.ux.TextEditor.enrichHTML(`@UUID[${t}]{${t}}`),
    );
    const templateLinks = await Promise.all(pTemplates);

    trait.selected = {};
    for (const [index, key] of values.entries()) {
      const link = templateLinks[index];
      trait.selected[key] = {
        name: context.config.hauntTemplates[key]?.label || key,
        link,
        broken: link === key,
      };
    }

    // Enrich description and notes
    const enrichHTMLOptions = {
      secrets: this.document.isOwner,
      rollData: context.rollData,
      relativeTo: this.actor,
      evaluate: false,
    };

    const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";

    const destruction = context.system.details?.destruction;
    const pDestruction = destruction
      ? CONFIG.ux.TextEditor.enrichHTML(destruction, enrichHTMLOptions)
      : Promise.resolve();
    pDestruction.then((html) => {
      context.destructionHTML = html || noDesc;
    });
    const effect = context.system.details?.effect;
    const pEffect = effect ? CONFIG.ux.TextEditor.enrichHTML(effect, enrichHTMLOptions) : Promise.resolve();
    pEffect.then((html) => {
      context.effectHTML = html || noDesc;
    });

    await Promise.all([pDestruction, pEffect]);

    this._prepareAttacks(context);
  }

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

  /**
   * @override
   * @protected
   * @param {string} fullId - Target ID
   * @param {object} context - Context object to store data into
   * @throws {Error} - If provided ID is invalid.
   * @returns {Promise<void>}
   */
  async _getTooltipContext(fullId, context) {
    const actor = this.actor,
      system = actor.system;

    // Lazy roll data
    const lazy = {
      get rollData() {
        this._cache ??= actor.getRollData();
        return this._cache;
      },
    };

    let rollData;
    const getNotes = async (context, all = true) => {
      const notes = await actor.getContextNotesParsed(context, { all, rollData, roll: false });
      return notes.map((n) => n.text);
    };

    let notes;
    const details = [];
    const paths = [];
    const sources = [];

    const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(fullId);
    const { id } = re?.groups ?? {};

    switch (id) {
      case "level": {
        const cr = lazy.rollData.details?.cr?.total ?? NaN;
        if (!cr) return;

        paths.push(
          { path: "@details.cr.total", value: pf1.utils.CR.fromNumber(cr) },
          { path: "@details.cr.offset", value: system.details.cr.offset },
          { path: "@details.cr.totalOffset", value: system.details.cr.totalOffset },
        );

        const _sources = [];
        for (const t of system.templates.standard) {
          const info = pf1.config.hauntTemplates[t];
          _sources.push({
            name: pf1.config.hauntTemplates[t]?.label || t,
            value: info.cr || 0,
          });

          const btag = info.crBonusTag;
          if (system.templates.standard.has(btag)) {
            _sources.push({
              name: pf1.config.hauntTemplates[btag]?.label || btag,
              value: info.crBonus || 0,
            });
          }
        }
        sources.push({ sources: _sources });
        break;
      }
      case "cl":
        paths.push({ path: "@details.cl", value: system.details.cl }, { path: "@cl", value: lazy.rollData.cl });
        break;
      case "health":
        paths.push(
          { path: "@attributes.hp.value", value: system.attributes.hp.value },
          { path: "@attributes.hp.max", value: system.attributes.hp.max },
        );
        break;
      case "init": {
        const init = system.attributes.init;
        paths.push({ path: "@attributes.init.total", value: init.total });
        if (init.value) {
          // npc lite sheet forced value
          paths.push({ path: "@attributes.init.value", value: init.value });
        }

        sources.push({
          sources: actor.getSourceDetails("system.attributes.init.total"),
        });

        rollData = actor.getRollData();
        notes = await getNotes("init");
        break;
      }
      default:
        return super._getTooltipContext(fullId, context);
    }

    context.details = details;
    context.paths = paths;
    context.notes = notes;
    context.sources = sources;
  }

  /* ----- Event Listeners and Handlers ----- */

  /**
   * Organize and classify Owned Items - We just need attacks
   *
   * @override
   * @private
   * @param {object} context - The data object to render the sheet
   * @returns {void}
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
    const value = formData.system.details.area?.size;
    if (Number.isFinite(value)) {
      formData.system.details.area.size = pf1.utils.getStandardDistance(value)[0];
    }

    return formData;
  }

  /** @inheritDoc */
  _focusTabByItem(_item) {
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
