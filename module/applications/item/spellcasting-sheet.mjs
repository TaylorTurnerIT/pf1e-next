const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

export class SpellcastingSheetPF extends HandlebarsApplicationMixin(ItemSheetV2) {
  /** @inheritDoc */
  static SHEET_CONFIG = {
    types: ["spellcasting"],
    makeDefault: true,
    createDialog: false,
  };

  /**
   * @hidden
   */
  static DEFAULT_OPTIONS = {
    id: "item-sheet-pf1-{id}",
    classes: ["pf1", "item", "spellcasting"],
    window: {
      icon: "fa-solid fa-book",
      contentClasses: ["standard-form"],
      resizable: true,
    },
    position: {
      height: "auto",
      width: 520,
    },
    form: {
      submitOnChange: true,
    },
    actions: {
      rollCasterLevel: this._rollCasterLevel,
      rollConcentration: this._rollConcentration,
    },
  };

  get title() {
    const title = super.title;
    if (this.item.actor)
      return `${title} – ${this.item.actor.name}`;
    return title;
  }

  /**
   * @hidden
   */
  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1-next/templates/items/spellcasting-sheet.hbs",
      scrollable: [".content"],
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.document.uuid.replaceAll(".", "-");

    return options;
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    const actor = this.actor,
      item = this.item,
      system = item.system;

    context.id = this.id;

    const isMetricDist = pf1.settings.distance.metric;

    Object.assign(context, {
      editable: this.isEditable,
      isOwner: this.item.isOwner,
      actor: this.actor,
      item: this.document,
      system: system,
      source: system._source,
      fields: system.schema.fields,
      config: pf1.config,
      levelConfig: [],
      choices: {},
      results: {},
      datasets: {},
      units: {
        distance: {
          tactical: isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
        },
      },
    });

    const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format;

    context.choices.abilities = Object.entries(pf1.config.abilities).map(([key, label]) => ({
      value: key,
      label: `${label} (${actor.system.abilities[key].total})`,
    }));

    for (let level = system.minSpellLevel; level <= system.maxSpellLevel; level++) {
      context.levelConfig.push({
        label: `PF1.SpellLevels.${level}`,
        path: `system.levels.${level}`,
        source: system.levels[level],
      });
    }

    return context;
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    switch (partId) {
      case "main":
        this._prepareMainContext(context, options);
        break;
    }

    return context;
  }

  /**
   * Prepare main sheet section
   *
   * @param {object} context - Context
   * @param {object} _options - Render options
   */
  async _prepareMainContext(context, _options) {
    const item = this.item;
    const scc = item.system;
    const actor = item.actor;

    const rollData = item.getRollData();

    context.choices.scale = Object.entries(pf1.config.spellcasting.scale)
      .map(([key, info]) => ({ value: key, label: info.label }));
    context.choices.type = Object.entries(pf1.config.spellcasting.type)
      .map(([key, info]) => ({ value: key, label: info.label }));

    const restrictions = [];
    const labelSchool = _loc("PF1.School");
    const labelSubschool = _loc("PF1.Subschool");
    const labelDescriptor = _loc("PF1.Descriptor");
    for (const [key, label] of Object.entries(pf1.config.spellSchools)) {
      restrictions.push({ value: key, label, group: labelSchool });
    }
    for (const [key, label] of Object.entries(pf1.config.spellSubschools)) {
      restrictions.push({ value: key, label, group: labelSubschool });
    }
    for (const [key, label] of Object.entries(pf1.config.spellDescriptors)) {
      restrictions.push({ value: key, label, group: labelDescriptor });
    }
    context.choices.schoolRestrictions = restrictions;

    const castsPerDayTables = pf1.config.casterProgression.castsPerDay[scc.type];
    context.hasProgressionChoices = Object.keys(castsPerDayTables).length > 1;

    if (scc.classOffset?.length && !/^\d+$/.test(scc.classOffset)) {
      /* global RollPF */
      const roll = RollPF.safeRollSync(scc.classOffset, rollData);
      context.results.classOffset = roll.total;
    }

    // Class selection list
    if (actor) {
      const collator = pf1.utils.i18n.sortCollator;
      const allClasses = actor.itemTypes.class
        .map((cls) => ({ value: cls.system.tag, label: `${cls.name} (${cls.system.level})` }))
        .sort((a, b) => collator.compare(a.label, b.label));
      allClasses.unshift({ value: "_hd", label: `${_loc("PF1.HitDie.one")} (${actor.system.attributes?.hd?.total})` });
      context.choices.classes = allClasses;
    }

    context.disabled = {
      scale: Object.keys(castsPerDayTables).length <= 1,
    };

    // Determine what spell levels are available
    context.spellLevels = [];
    const levels = scc.preparedTable?.at(-1) ?? [];

    for (let i = 0; i < levels.length; i++) {
      context.spellLevels.push({
        level: i,
        source: scc._source.levels?.[i],
        label: `PF1.SpellLevels.${i}`,
        enabled: levels[i] >= 0,
        fields: context.fields.levels.element.fields,
        prefix: `system.levels.${i}`,
      });
    }

    if (!scc.cantrips) context.spellLevels[0].enabled = false;

    context.hasCasts = scc.spellPoints.enabled !== true && scc.spontaneous;

    const profileId = this.item.system.identifier;

    context.datasets.ability = {
      tooltip: `@ablMod : ${rollData.ablMod}<br>@spellcasting.abilityMod : ${rollData.ablMod}<br>@spells.${profileId}.abilityMod : ${rollData.ablMod}`,
    };
  }

  /**
   * @protected
   * @this {SpellcastingSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _rollCasterLevel(event, target) {
    return this.item.system.rollCasterLevel({ event });
  }

  /**
   * @protected
   * @this {SpellcastingSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _rollConcentration(event, target) {
    return this.item.system.rollConcentration({ event });
  }

  #controller;

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    this.window.content.addEventListener("pointerenter", this.#onPointerEnter.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });
    this.window.content.addEventListener("pointerleave", this.#onPointerLeave.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();
  }

  /**
   * Pointer Enter event handler delegate
   *
   * @hidden
   * @internal
   * @category Tooltips
   * @param {PointerEvent} event
   */
  #onPointerEnter(event) {
    const target = event.target;

    if (target.dataset.tooltipExtended) {
      this.#onActivateExtendedTooltip(event, target);
    }
  }

  /**
   * Pointer Leave event handler delegate
   *
   * @hidden
   * @internal
   * @category Tooltips
   * @param {PointerEvent} event
   */
  #onPointerLeave(event) {
    const target = event.target;

    if (target.dataset.tooltipExtended) {
      game.tooltip.deactivate();
    }
  }

  /**
   * Handle extended tooltip on hover activation.
   *
   * Async to reduce UX impact.
   *
   * @private
   * @category Tooltips
   * @param {Event} event
   * @param target
   */
  async #onActivateExtendedTooltip(event, target) {
    const id = target.dataset.tooltipExtended;
    if (!id) return;

    /** @type {SourceTooltipContext} */
    const context = { actor: this.actor, bonusTypes: pf1.config.bonusTypes, config: pf1.config };
    await this._getTooltipContext(id, context);

    context.sources = context.sources?.filter((list) => list.sources?.length > 0);
    if (!context.notes?.length) delete context.notes;
    // TODO: Filter out sources that give +0
    // TODO: Mark some sources to be kept despite +0

    // Ignore empty tooltips
    if (
      !(
        context.header
        || context.hint
        || context.paths?.length > 0
        || context.sources?.length > 0
        || context.details?.length > 0
        || context.notes?.length > 0
      )
    ) {
      return;
    }

    const template = document.createElement("template");
    template.innerHTML = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/tooltips/source-breakdown-tooltip.hbs",
      context,
    );

    Hooks.callAll("pf1.app.tooltip.render", this, id, template);

    game.tooltip.activate(target, {
      html: template.content,
      cssClass: "pf1 source-breakdown",
      direction: target.dataset.tooltipDirection || undefined,
    });
  }

  /**
   * @protected
   * @category Tooltips
   * @param {string} fullId
   * @param {object} context
   */
  async _getTooltipContext(fullId, context) {
    const actor = this.actor;

    const profile = this.item.system;

    // Lazy roll data
    const lazy = {
      get rollData() {
        this._cache ??= actor.getRollData();
        return this._cache;
      },
    };

    const getNotes = async (context, all = true) => {
      const notes = await actor.getContextNotesParsed(context, { all, rollData: lazy.rollData, roll: false });
      return notes.map((n) => n.text);
    };

    // eslint-disable-next-line no-unassigned-vars
    let header, subHeader, hint;
    /** @type {Array<SourceDetail>} */
    const details = [];
    /** @type {Array<SourcePath>} */
    const paths = [];
    /** @type {Array<SourceGroup>} */
    const sources = [];
    let notes;

    switch (fullId) {
      case "level":
        paths.push({
          path: `@spells.${profile.identifier}.cl.total`,
          value: profile.cl.total,
        });
        sources.push({
          sources: actor.getSourceDetails(`system.spells.${profile.identifier}.cl.total`),
          untyped: true,
        });

        notes = await getNotes(`spell.cl.${profile.identifier}`);
        break;
      case "concentration":
        paths.push({
          path: `@spells.${profile.identifier}.concentration.total`,
          value: this.item.system.concentration?.total,
        });
        sources.push({
          sources: actor.getSourceDetails(`system.spells.${profile.identifier}.concentration.total`),
          untyped: true,
        });

        notes = await getNotes(`spell.concentration.${profile.identifier}`);
        break;
      case "asf":
        paths.push(
          {
            path: "@asf.base",
            value: actor.system.asf.base,
            unit: "%",
          },
          {
            path: `@spells.${profile.identifier}.asf.total`,
            value: profile.asf.total,
            unit: "%",
          },
        );
        sources.push({
          sources: actor.getSourceDetails(`system.spells.${profile.identifier}.asf.total`),
          untyped: true,
        });
        notes = await getNotes(`spell.asf.${profile.identifier}`);
        break;
      case "range.close":
      case "range.medium":
      case "range.long": {
        const unit = fullId.split(".", 2).pop();
        paths.push({
          path: `@spells.${profile.identifier}.range.${unit}`,
          value: profile.range[unit],
          unit: pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
        });
        break;
      }
    }

    Object.assign(context, {
      header,
      hint,
      subHeader,
      details,
      paths,
      sources,
      notes: notes ?? [],
    });
  }
}
