import * as PF1CONST from "../../const.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/**
 * Action Sheet
 *
 * @hideconstructor
 */
export class ActionSheet extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {Record<string, AbortController>} */
  #controllers = {
    content: null,
  };

  /**
   * @hidden
   * @internal
   * @returns {AbortSignal}
   */
  get abortSignal() {
    return this.#controllers.content?.signal;
  }

  /** @type {pf1.models.components.Action} */
  get action() {
    return this.document;
  }

  /** @type {pf1.models.components.Action} */
  get document() {
    return this.options.document;
  }

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "action-sheet-{id}",
    classes: ["pf1", "sheet", "action", "standard-form"],
    window: {
      icon: "fa-solid fa-hand-sparkles",
      resizable: true,
      controls: [
        {
          icon: "fa-solid fa-dice-d20",
          label: "PF1.Use.Verb",
          action: "use",
          ownership: "OWNER",
        },
      ],
    },
    position: {
      width: 580,
      height: 720,
    },
    form: {
      handler: this.#onSubmit,
      closeOnSubmit: false,
      submitOnClose: true,
      submitOnChange: true,
    },
    tabs: [
      {
        navSelector: "nav.tabs[data-group='primary']",
        contentSelector: "section.primary-body",
        initial: "description",
        group: "primary",
      },
    ],
    actions: {
      use: this._onUse,

      // Document
      copyUuid: { handler: this.#onCopyUuid, buttons: [0, 2] },
      editImage: this._onEditImage,

      // Misc
      editDescription: this._onEditDescription,

      // Manual Attacks
      addAttack: this._onAttackControl,
      removeAttack: this._onRemoveAttack,

      // Damage
      addDamagePart: this._onAddDamagePart,
      removeDamagePart: this._onRemoveDamagePart,
      selectDamageType: this._onSelectDamageType,

      // Notes
      addCardNote: this._onCreateCardNote,
      deleteCardNote: this._onDeleteCardNote,

      // Conditionals
      addConditional: this._onCreateConditional,
      removeConditional: this._onDeleteConditional,
      addConditionalModifier: this._onCreateConditionalModifier,
      removeConditionalModifier: this._onDeleteConditionalModifier,

      // Traits
      editMaterial: this._onMaterialSelector,
    },
  };

  static PARTS = {
    root: {
      root: true,
      template: "systems/pf1-next/templates/apps/action/action-sheet.hbs",
    },
    header: {
      template: "systems/pf1-next/templates/apps/action/tabs/action-header.hbs",
    },
    nav: {
      template: "templates/generic/tab-navigation.hbs",
    },
    description: {
      template: "systems/pf1-next/templates/apps/action/tabs/action-description.hbs",
      scrollable: [""],
    },
    usage: {
      template: "systems/pf1-next/templates/apps/action/tabs/action-usage.hbs",
      templates: ["systems/pf1-next/templates/apps/action/parts/notes.hbs"],
      scrollable: [""],
    },
    details: {
      template: "systems/pf1-next/templates/apps/action/tabs/action-details.hbs",
      templates: ["systems/pf1-next/templates/apps/action/parts/damage.hbs"],
      scrollable: [""],
    },
    misc: {
      template: "systems/pf1-next/templates/apps/action/tabs/action-misc.hbs",
      templates: ["systems/pf1-next/templates/apps/action/parts/targets.hbs"],
      scrollable: [""],
    },
    conditionals: {
      template: "systems/pf1-next/templates/apps/action/tabs/action-conditionals.hbs",
      templates: ["systems/pf1-next/templates/internal/damage-type-visual.hbs"],
      scrollable: [""],
    },
  };

  static TABS = {
    primary: {
      initial: "description",
      tabs: [
        {
          id: "description",
          label: "PF1.Description",
        },
        {
          id: "usage",
          label: "PF1.Usage.Label",
        },
        {
          id: "details",
          label: "PF1.Details",
        },
        {
          id: "misc",
          label: "PF1.Misc.Label",
        },
        {
          id: "conditionals",
          label: "PF1.Conditionals.many",
        },
      ],
    },
  };

  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.document.uuid.replaceAll(".", "-");

    return options;
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    const actor = this.actor;
    if (actor) return `${this.item.name}: ${this.action.name} – ${actor.name}`;
    return `${this.item.name}: ${this.action.name}`;
  }

  /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} */
  get item() {
    return this.action.item;
  }

  /** @type {pf1.documents.ActorPF} */
  get actor() {
    return this.item.actor;
  }

  /**
   * @override
   * @hidden
   */
  _preFirstRender(context, options) {
    super._preFirstRender(context, options);

    this.item.apps[this.id] = this;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _getFrameButtons(options) {
    const buttons = super._getFrameButtons(options);

    buttons.push({
      icon: "fa-solid fa-passport",
      label: "APPLICATION.ACTIONS.CopyUuid",
      action: "copyUuid",
    });

    return buttons;
  }

  /**
   * @override
   * @hidden
   */
  _preClose(options) {
    super._preClose(options);

    delete this.item.apps[this.id];
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const action = this.action;
    const item = this.item;
    const actor = this.actor;

    const editable = this.isEditable;

    const source = action._source; // Source data

    const context = {
      ...(await super._prepareContext(options)),
      id: this.id,
      isGM: game.user.isGM,
      config: pf1.config,
      editable,
      cssClass: editable ? "editable" : "locked",
      action,
      source,
      fields: action.schema.fields,
      item,
      actor,
      img: action.img,
      // Action details
      actionType: action.actionType,
      hasAttack: action.hasAttack,
      // Item details
      inherit: {},
      isSpell: item.type === "spell",
      // Other
      rollData: action.getRollData(),
      choices: {
        // damageTypes: pf1.registry.damageTypes.toObject(),
        areaTemplateTypes: pf1.utils.internal.getTemplateTypes(),
        areaExpansion: { ...pf1.config.areaExpansion },
        targetDisposition: pf1.config.targetDisposition,
        distanceUnits: foundry.utils.deepClone(pf1.config.distanceUnits),
        expansionDisabled: action.areaTemplate.type === "line",
        disableOrigin: !action.areaTemplate.type || (action.areaTemplate.origin.self && action.areaTemplate.type === "circle"),
      },
      settings: {},
      targetSpacing: {
        visible: !action.areaTemplate?.type || action.targets?.spacing,
        classes: action.areaTemplate?.type ? "invalid" : "",
        dataset: action.areaTemplate?.type
          ? { tooltip: "PF1.Application.Action.Targets.spacing.NotUsable" }
          : {},
      },
    };

    // Remove redundant choice
    delete context.choices.distanceUnits.none;

    // Remove invalid choice
    if (action.areaTemplate?.type !== "circle") {
      delete context.choices.areaExpansion.emanation;
    }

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

    const action = this.action;

    switch (partId) {
      case "description": {
        const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";

        const description = action.description;
        context.descriptionHTML = description
          ? await CONFIG.ux.TextEditor.enrichHTML(description, {
              secrets: context.owner,
              rollData: context.rollData,
              relativeTo: this.actor,
              evaluate: false,
            })
          : noDesc;
        break;
      }
      case "usage":
        this._prepareUsageTab(context, options);
        break;
      case "details":
        this._prepareDetailsTab(context, options);
        break;
      case "misc":
        context.user = game.user;
        break;
      case "conditionals":
        this._prepareConditionalsTab(context, options);
        break;
    }

    return context;
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareUsageTab(context, options) {
    const action = this.action;
    const item = this.item;

    context.settings.revisedActions = game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy");

    context.choices.limitedUsePeriods = { ...pf1.config.limitedUsePeriods };
    if (!item.isPhysical) delete context.choices.limitedUsePeriods.single;

    context.choices.abilityActivationTypes = context.unchainedActionEconomy
      ? pf1.config.abilityActivationTypes_unchained
      : pf1.config.abilityActivationTypes;

    const chargedUsePeriods = new Set([...Object.keys(pf1.config.limitedUsePeriods), "charges"]);
    chargedUsePeriods.delete("single"); // Single is special
    context.showMaxChargeFormula = chargedUsePeriods.has(action.uses.self.per);
    context.defaultChargeFormula = item.system.getDefaultChargeFormula();

    context.isSelfCharged = action.isSelfCharged;

    context.canInputDuration = !["", "turn", "inst", "perm", "seeText"].includes(action.duration.units);

    context.activation = action.activation;
    context.costlessActivation = !context.activation.type || pf1.config.costlessActivation.has(context.activation.type);

    // HACK: Fix ammo type pre-selection when undefined: selectOptions does not like undefined
    // Contamination of source doesn't matter too much for this
    const { source } = context;
    if (source.ammo?.type === undefined) {
      source.ammo ??= {};
      source.ammo.type = "";
    }

    if (action.hasRange) {
      context.canInputRange = ["ft", "mi", "spec"].includes(action.range.units);
      context.canInputMinRange = ["ft", "mi", "spec"].includes(action.range.minUnits);
      context.isRangeFormula = ["ft", "mi"].includes(action.range.units);
      context.showMaxRangeIncrements = action.range.units === "ft";
      context.minRangeAvailable = ["reach", "ft", "mi", "seeText"].includes(action.range.units);
    }

    // Action Details
    if (context.isSpell) {
      context.usesSpellPoints = item.system.usesSpellPoints;
      context.standardSlots = !context.usesSpellPoints;
      if (!this.actor) {
        // Pretend this uses everything when not on an actor
        context.usesSpellPoints = true;
        context.standardSlots = true;
      }
    }

    context.canUseAmmo = context.isNaturalAttack !== true && context.hasAttack;
    if (context.canUseAmmo) {
      context.usesAmmo = !!action.ammo.type;
      if (context.usesAmmo) {
        context.inherit.misfire = item?.system.ammo?.misfire ?? null;
      }

      context.inherit.ammo = item?.system.ammo?.type;
      context.choices.ammoTypes = {
        none: _loc("PF1.None"),
        "": _loc("PF1.InheritAs", {
          inherited: pf1.config.ammoTypes[context.inherit.ammo] || _loc("PF1.None"),
        }),
        ...pf1.config.ammoTypes,
      };
    }
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareDetailsTab(context, options) {
    const action = this.action;
    const item = this.item;

    context.hasDamage = action.hasDamage;
    context.isHealing = context.actionType === "heal";
    context.isHarmful = context.hasDamage && action.actionType !== "heal";
    context.isHarmless = !context.isHarmful;

    context.isCombatManeuver = action.isCombatManeuver;

    context.inherit.enh = item.system.enh || 0;

    // Can have crit and non-crit damage, or simply show them if they've been defined.
    context.canCrit = action.hasAttack && action.ability?.critRange > 0 && action.ability?.critMult > 1;
    context.hasCritDamage = context.canCrit || action.damage?.critParts?.length > 0;
    context.hasNonCritDamage = context.canCrit || action.damage?.nonCritParts?.length > 0;

    // Prepare attack specific stuff
    if (item.type === "attack") {
      context.isWeaponAttack = item.system.subType === "weapon";
      context.isNaturalAttack = item.system.subType === "natural";
    }

    // Can hold (attacks & weapons only and only if they have attack rolls that aren't natural attacks or pure ranged attacks)
    const isPureRanged = action.isRanged && action.actionType !== "twak";
    context.canHold = action.hasAttack && context.isNaturalAttack !== true && !isPureRanged;

    if (context.canHold) {
      // Inherited held option's name if any
      context.inheritedHeld = ["attack", "weapon"].includes(item.type)
        ? pf1.config.weaponHoldTypes[context.item.system.held]
        : null;

      // Ability damage multiplier from held
      let held = context.action.held;
      if (held === "oh" && this.actor?.changeFlags.has("doubleSlice")) held = "1h";
      context.heldAbilityMultiplier = pf1.config.abilityDamageHeldMultipliers[held] ?? 1;
    }

    // Add alignments
    context.alignments = this._prepareAlignments();

    // Key and Default ability score
    // TODO: Should be allowed for most things eventually that can be class linked and once class key ability can be configured.
    context.hasKeyAbility = this.item?.type === "spell";
    let keyAbility, keyAbilityLabel;
    if (context.hasKeyAbility) {
      const profile = this.item.system.getProfile()?.system;
      keyAbility = profile?.ability;
      keyAbilityLabel = pf1.config.abilities[keyAbility];
    }

    context.choices.ability = {
      _key: _loc(keyAbility ? "PF1.AbilityScore.KeyRef" : "PF1.AbilityScore.Key", {
        ability: keyAbilityLabel,
      }),
      ...pf1.config.abilities,
    };

    context.choices.attackAbility = {
      _key: _loc(keyAbility ? "PF1.AbilityScore.KeyRef" : "PF1.AbilityScore.Key", {
        ability: keyAbilityLabel,
      }),
      _default: _loc("PF1.DefaultRef", {
        value: pf1.config.abilities[action._defaultAttackAbility] || _loc("PF1.None"),
      }),
      ...pf1.config.abilities,
    };

    context.choices.damageAbility = {
      _key: _loc(keyAbility ? "PF1.AbilityScore.KeyRef" : "PF1.AbilityScore.Key", {
        ability: keyAbilityLabel,
      }),
      _default: _loc("PF1.DefaultRef", {
        value: pf1.config.abilities[action._defaultDamageAbility] || _loc("PF1.None"),
      }),
      ...pf1.config.abilities,
    };

    if (!context.hasKeyAbility) {
      delete context.choices.ability._key;
      delete context.choices.attackAbility._key;
      delete context.choices.damageAbility._key;
    }

    // Power attack multiplier if inherited
    context.paMultiplier = action.getPowerAttackMult();

    // Prepare attack configuration
    context.extraAttacksTypes = Object.fromEntries(
      Object.entries(pf1.config.extraAttacks).map(([key, { label }]) => [key, label]),
    );

    context.extraAttacksConfig = { ...pf1.config.extraAttacks[action.extraAttacks?.type] };
    context.extraAttacksConfig.allowCustom = context.extraAttacksConfig.manual || context.extraAttacksConfig.formula;

    // Pre-localize choices and feed Field
    context.maneuverTypes = pf1.registry.actions.maneuver.getLabels({ sort: true });
  }

  /**
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */ _prepareConditionalsTab(context, options) {
    // Prepare stuff for actions with conditionals
    if (!context.action.conditionals?.size) return;

    const action = this.action;

    const targets = action.getConditionalTargets();
    context.choices.conditionalTargets = targets;
    context.hasConditionalTargets = !foundry.utils.isEmpty(targets);
    context.conditionals = [...action.conditionals].map((c) => ({ ...c, _id: c.id }));
    for (const cond of context.conditionals) {
      cond._path = `conditionals.${cond._id}`;
      cond.modifiers = [...cond.modifiers].map((m) => ({ ...m, _id: m.id }));
      for (const mod of cond.modifiers) {
        mod._path = `${cond._path}.modifiers.${mod._id}`;
        mod.targetEntry = targets[mod.target];
        mod.subTargets = mod.targetEntry?.choices;
        mod.choices = {
          modifierTypes: action.getConditionalModifierTypes(mod.target),
          critical: action.getConditionalCritical(mod.target),
        };

        // Damage type supporting data
        mod.damage = new pf1.models.action.DamagePartModel({ types: mod.damageType });
      }
    }
  }

  _prepareAlignments() {
    const alignments = this.action.alignments ?? {};

    const choices = {};

    for (const [type, label] of Object.entries(pf1.config.damageResistances)) {
      choices[type] = {
        id: type,
        label,
        value: alignments[type],
      };
    }

    return choices;
  }

  #dragDrop;

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#dragDrop ??= new foundry.applications.ux.DragDrop.implementation({
      dragSelector: ".draggable",
      permissions: {
        drop: this._canDragDrop.bind(this),
      },
      callbacks: {
        dragstart: this._onDragStart.bind(this),
        drop: this._onDrop.bind(this),
      },
    });

    this.#dragDrop.bind(this.window.content);

    this.#controllers.content?.abort();
    this.#controllers.content = new AbortController();

    if (!this.isEditable) this._toggleDisabled(true);
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#dragDrop = null;
  }

  /**
   * Non-action button clicks
   *
   * @hidden
   * @protected
   * @param {PointerEvent} event - Triggering event
   * @param {HTMLElement} target - Click target
   * @returns {boolean} - True if this click was handled, false otherwise
   */
  _onClick(event, target) {
    // <input> handle

    if (target instanceof HTMLInputElement) {
      // Select the whole text on click
      if (target.classList.contains("select-on-click")) {
        target.select();
        return true;
      }
    }

    return false;
  }

  /**
   * Open Material Selector
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onMaterialSelector(event, target) {
    event.preventDefault();

    const name = target.dataset.for;

    let app = Object.values(this.action.apps).find(
      (o) => o instanceof pf1.applications.MaterialSelector && o.name === name && o.document === this.action,
    );
    app ??= new pf1.applications.MaterialSelector({ name, document: this.action });
    app.render({ force: true, focus: true });
  }

  /**
   * @override
   * @hidden
   */
  _onDragStart(event) {
    const elem = event.currentTarget;

    // Drag conditional
    if (elem.dataset?.conditional) {
      const conditional = this.action.conditionals.get(elem.dataset?.conditional);
      const dragData = {
        type: pf1.const.dragTypes.conditional,
        data: conditional.toObject(),
      };
      event.dataTransfer.setData("text/plain", JSON.stringify(dragData));
    }
  }

  /**
   * Foundry defaults to isGM check.
   *
   * @override
   * @hidden
   */
  _canDragStart(selector) {
    return this.isEditable;
  }

  /**
   * Foundry defaults to isGM check.
   *
   * @override
   * @hidden
   */
  _canDragDrop(selector) {
    return this.isEditable;
  }

  /**
   * @override
   * @hidden
   */
  async _onDrop(event) {
    event.preventDefault();
    event.stopPropagation();

    const dropData = CONFIG.ux.TextEditor.getDragEventData(event);
    const { type } = dropData;

    // Droped into a text box or textarea
    if (event.target.matches("textarea,input[type='text']")) {
      return this._onTextDrop(event, dropData);
    }

    const action = this.action;
    switch (type) {
      // Handle conditionals
      case pf1.const.dragTypes.conditional: {
        const conditional = dropData.data;
        const targets = action.getConditionalTargets();

        // Check targets and her fields for valid values, reset if necessary
        for (const modifier of Object.values(conditional.modifiers ?? {})) {
          if (!(modifier.target in targets)) {
            delete modifier.target;
          }
          if (modifier.subTarget) {
            const choices = targets?.[modifier.target]?.choices;
            if (!choices || !(modifier.subTarget in choices)) delete modifier.subTarget;
          }
          if (modifier.type) {
            const modTarges = action.getConditionalModifierTypes(modifier.target);
            if (!(modifier.type in modTarges)) delete modifier.type;
          }
          if (modifier.critical) {
            const critTargets = action.getConditionalCritical(modifier.target);
            if (!(modifier.critical in critTargets)) delete modifier.critical;
          }
        }

        // Renew conditional ID
        delete conditional._id;

        this.changeTab("conditionals", "primary");
        await pf1.models.components.Conditional.create(conditional, { parent: this.action });
      }
    }
  }

  /**
   * Handle dropping content-linkable data to `<textarea>` or text `<input>`
   *
   * @internal
   * @param {DragEvent} event
   * @param {object} dropData
   * @returns {Promise<void>}
   */
  async _onTextDrop(event, dropData) {
    if (!dropData) return;

    const elem = event.currentTarget;
    if (elem.disabled || elem.readOnly) return;

    event.preventDefault();
    event.stopPropagation();

    const link = await CONFIG.ux.TextEditor.getContentLink(dropData, { relativeTo: this.actor });
    if (!link) return void ui.notifications.warn("PF1.Error.InvalidContentLinkDrop", { localize: true });

    // Insert link
    // TODO: Replace painted text if any
    elem.value = elem.value ? elem.value + "\n" + link : link;

    this.submit({ event });
  }

  /**
   * Create Card Note
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onCreateCardNote(event, target) {
    event.preventDefault();

    const { name } = target.dataset;

    const notes = foundry.utils.getProperty(this.action.toObject(), name) ?? [];
    notes.push("");
    const updateData = { [name]: notes };

    this.action.update(updateData);
  }

  /**
   * Delete Card Note
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDeleteCardNote(event, target) {
    event.preventDefault();

    const { name } = target.dataset;

    const index = Number(target.dataset.index);
    /** @type {Array<string>} */
    const notes = foundry.utils.getProperty(this.action.toObject(), name) ?? [];
    const toDeleteNote = notes[index];
    notes.splice(index, 1);
    const updateData = { [name]: notes };

    // We want to skip the dialog if the note is empty
    const isEmpty = toDeleteNote?.length === 0;
    const effectiveSkipDialog = isEmpty || pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-note-{id}",
          classes: ["pf1", "delete-prompt", "delete-card-note"],
          window: {
            title: _loc("PF1.CardNotes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.CardNotes.Delete.Confirm", { item: this.action.name })}</p><blockquote>${toDeleteNote}</blockquote>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) this.action.update(updateData);
  }

  /**
   * Edit Description
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onEditDescription(event, target) {
    if (!this.isEditable) throw new Error("Document is not editable!");

    event.preventDefault();

    const result = await pf1.applications.HTMLEditor.wait({
      document: this.action,
      path: "description",
      window: { title: `${_loc("PF1.Description")} – ${this.title}` },
    });

    if (result === null) return;

    this.action.update({ description: result });
  }

  /**
   * Add Conditional
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onCreateConditional(event, target) {
    event.preventDefault();

    return pf1.models.components.Conditional.create([{}], { parent: this.action });
  }

  /**
   * Add Conditional
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDeleteConditional(event, target) {
    event.preventDefault();

    const conditionalId = target.closest("[data-conditional]").dataset.conditional;
    const conditional = this.action.conditionals.get(conditionalId);

    if (!conditional) throw new Error(`Conditional ${conditionalId} not found!`);

    const isEmpty = !conditional.modifiers?.size;

    const effectiveSkipDialog = isEmpty || pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-conditional-{id}",
          classes: ["pf1", "delete-prompt", "delete-conditional"],
          window: {
            title: _loc("PF1.Conditionals.Delete.Title", {
              conditional: conditional.name ?? _loc("PF1.Unknown"),
            }),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Conditionals.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) return conditional.delete();
  }

  /**
   * Add Conditional
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onCreateConditionalModifier(event, target) {
    event.preventDefault();

    const conditionalId = target.closest("[data-conditional]").dataset.conditional;
    /** @type {pf1.models.components.Conditional} */
    const conditional = this.action.conditionals.get(conditionalId);

    return pf1.models.components.ConditionalModifier.create([{}], { parent: conditional });
  }

  /**
   * Add Conditional
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onDeleteConditionalModifier(event, target) {
    event.preventDefault();

    const li = target.closest(".conditional-modifier");
    const conditional = this.action.conditionals.get(li.dataset.conditional);
    const modifierId = li.dataset.modifier;
    const modifier = conditional.modifiers.get(modifierId);

    if (!modifier) throw new Error(`Conditional Modifier Effect ${modifierId} not found!`);

    const effectiveSkipDialog
      = modifier.isEmpty || pf1.utils.internal.getSkipDialog("skipDestructivePrompts", event.shiftKey);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          id: "delete-modifier-{id}",
          classes: ["pf1", "delete-prompt", "delete-modifier"],
          window: {
            title: _loc("PF1.Conditionals.Modifiers.Delete.Title", {
              conditional: conditional.name ?? _loc("PF1.Unknown"),
            }),
            icon: "fa-solid fa-trash",
          },
          content: `<p>${_loc("PF1.Conditionals.Modifiers.Delete.Confirm", { item: this.item.name })}</p>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) return modifier.delete();
  }

  /**
   * Add or remove a damage part from the damage formula
   *
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event     The original click event
   * @param {HTMLElement} target
   * @returns {Promise}
   */
  static async _onAddDamagePart(event, target) {
    event.preventDefault();
    const list = target.closest(".damage[data-key]");
    const { key: path } = list.dataset;

    const damageParts = foundry.utils.getProperty(this.action.toObject(), path) ?? [];
    damageParts.push({});
    const updateData = { [path]: damageParts };

    this.action.update(updateData);
  }

  /**
   * Add or remove a damage part from the damage formula
   *
   * @private
   * @param {PointerEvent} event     The original click event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onRemoveDamagePart(event, target) {
    event.preventDefault();

    // Damage section (e.g. nonCritParts)
    const damageEl = target.closest(".damage[data-key]");
    const { key: path } = damageEl.dataset;

    const damageParts = foundry.utils.getProperty(this.action.toObject(), path) ?? [];
    if (!damageParts.length) throw new Error("No parts found to delete!");

    // Damage part
    const partEl = target.closest(".damage-part[data-index]");
    const index = parseInt(partEl.dataset.index);
    if (!(Number.isFinite(index) && index >= 0 && index < damageParts.length))
      throw new Error(`Damage part index out of range: ${index}`);

    damageParts.splice(index, 1);
    const updateData = { [path]: damageParts };

    this.action.update(updateData);
  }

  /**
   * @private
   * @this {ActionSheet}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onSelectDamageType(event, target) {
    event.preventDefault();

    // Check for normal damage part
    const actionDamagePartEl = target.closest(".damage-part[data-index]");
    if (actionDamagePartEl) {
      const damageIndex = Number(actionDamagePartEl.dataset.index);
      const damagePart = target.closest(".damage[data-key]").dataset.key;
      const parts = foundry.utils.getProperty(this.action, damagePart);
      if (!Number.isFinite(damageIndex) || damageIndex >= parts.length || damageIndex < 0)
        throw new Error(`Invalid damage part index: ${damageIndex}`);
      if (!damagePart) throw new Error("Missing damage part data path!");

      const app = new pf1.applications.DamageTypeSelector(
        this.action,
        `${damagePart}.${damageIndex}.types`,
        foundry.utils.getProperty(this.action, damagePart)[damageIndex].types,
        {
          updateCallback: (update) => {
            const damageArray = foundry.utils.getProperty(this.action.toObject(), damagePart) ?? [];
            damageArray[damageIndex].types = update;
            this.action.update({ [damagePart]: damageArray });
          },
        },
      );
      return app.render(true);
    }

    // Check for conditional damage
    const modifierEl = target.closest("[data-modifier]");
    if (modifierEl) {
      const { conditional: conditionalId, modifier: modifierId } = modifierEl.dataset;

      /** @type {pf1.models.components.Conditional} */
      const conditional = this.action.conditionals.get(conditionalId);

      /** @type {pf1.models.components.ConditionalModifier} */
      const modifier = conditional?.modifiers.get(modifierId);
      if (!modifier) return void console.warn("Conditional modifier not found!");

      const app = new pf1.applications.DamageTypeSelector(modifier, "damageType", modifier.damageType, {
        updateCallback: (update) => {
          modifier.update({ damageType: update });
        },
      });
      return app.render(true);
    }

    throw new Error("Could not find damage part data");
  }

  /**
   * Add Extra Attack
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onAttackControl(event, target) {
    event.preventDefault();

    const manualExtraAttacks = this.action.toObject().extraAttacks?.manual ?? [];

    manualExtraAttacks.push({ formula: "", name: "" });
    const updateData = { extraAttacks: { manual: manualExtraAttacks } };

    this.action.update(updateData);
  }

  /**
   * Remove Extra Attack
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @returns {Promise<void>}
   */
  static async _onRemoveAttack(event, target) {
    event.preventDefault();

    const partIdx = parseInt(target.closest(".attack-part[data-attack-part]")?.dataset.attackPart);
    if (!(partIdx >= 0 && Number.isFinite(partIdx))) throw new Error(`Invalid attack index: ${partIdx}`);

    const manualExtraAttacks = this.action.toObject().extraAttacks?.manual ?? [];

    manualExtraAttacks.splice(partIdx, 1);
    const updateData = { extraAttacks: { manual: manualExtraAttacks } };

    this.action.update(updateData);
  }

  /**
   * Use Action
   *
   * @private
   * @this {ActionSheet}
   * @param {PointEvent} event
   * @param {HTMLElement} target
   */
  static _onUse(event, target) {
    const options = { event };
    if (event.shiftKey) options.skipDialog = true;
    this.action.use(options);
  }

  /**
   * Clone of item/actor sheet image editor callback.
   *
   * @private
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onEditImage(event, target) {
    const path = target.dataset.edit;

    const currentImage = foundry.utils.getProperty(this.action, path);

    const fp = new foundry.applications.apps.FilePicker.implementation({
      type: "image",
      current: currentImage,
      callback: (newPath) => this.action.update({ [path]: newPath }),
      top: this.position.top + 40,
      left: this.position.left + 10,
    });
    fp.browse();
  }

  /**
   * Copy of DocumentSheet.#onCopyUuid
   *
   * @this {ActionSheet}
   * @param {PointEvent}  event
   * @param {HTMLElement} target
   */
  static #onCopyUuid(event, target) {
    event.preventDefault(); // Don't open context menu
    event.stopPropagation(); // Don't trigger other events
    if (event.detail > 1) return; // Ignore repeated clicks
    const id = event.button === 2 ? this.document.id : this.document.uuid;
    const type = event.button === 2 ? "id" : "uuid";
    const label = _loc(this.document.constructor.metadata.label);
    game.clipboard.copyPlainText(id);
    ui.notifications.info("DOCUMENT.IdCopiedClipboard", { format: { label, type, id } });
  }

  /**
   * @this {ActionSheet}
   * @param {Event} event
   * @param {HTMLFormElement} form
   * @param {object} formData
   */
  static async #onSubmit(event, form, formData) {
    formData = foundry.utils.expandObject(formData.object);

    const oldData = this.action.toObject(true, false);

    // Merge partial damage data to preserve overall data
    if (formData.damage) {
      for (const [key, array] of Object.entries(formData.damage)) {
        if (Array.isArray(array)) continue;
        const damage = oldData.damage[key] ?? [];
        for (const [idx, data] of Object.entries(array)) {
          damage[idx] = foundry.utils.mergeObject(damage[Number(idx)] ?? {}, data);
        }
        formData.damage[key] = damage;
      }
    }

    // Conditionals & Modifiers
    if (formData.conditionals) {
      for (const cond of Object.values(formData.conditionals)) {
        if (!cond.modifiers) continue;
        for (const mod of Object.values(cond.modifiers)) {
          for (const [key, value] of Object.entries(mod)) {
            // Replace special __delete key with actual deletion
            if (value === "__delete") mod[key] = _del;
          }
        }
      }
    }

    // Adjust Material Addons object to array
    const material = formData.material;
    if (material?.addon) {
      material.addon = Object.entries(material.addon)
        .filter(([_, chosen]) => chosen)
        .map(([key]) => key);
    }

    this.action.update(formData);
  }

  /**
   * @override
   * @hidden
   */
  _tearDown(options) {
    super._tearDown(options);

    delete this.item.apps[this.id];

    this.#controllers.content?.abort();
    this.#controllers.content = null;

    // TODO: Add timer to free the sheet from the action?
    // WeakRef usage already in place in action datamodel may be sufficient
  }

  /**
   * Copy from core DocumentSheet#isEditable
   *
   * @type {boolean}
   */
  get isEditable() {
    const item = this.item;
    if (!item.testUserPermission(game.user, "OWNER")) return false;

    if (!foundry.utils.isEmpty(item.system._pending)) {
      return false; // Not editable if item has pending migrations
    }

    let editable = this.options.editable !== false;
    if (item.pack) {
      const pack = game.packs.get(item.pack);
      if (pack.locked) editable = false;
    }
    return editable;
  }

  /**
   * Copy of document sheet's function
   *
   * @protected
   * @param {boolean} disabled - Should inputs be disabled?
   */
  _toggleDisabled(disabled) {
    for (const el of this.element.querySelectorAll("secret-block"))
      el.revealable = !disabled;

    if (!this.form) return;
    const framed = this.options.window.frame;
    for (const element of this.form.elements) {
      if (!framed || element.closest(".window-content")) element.disabled = disabled;
    }
    const contentEl = framed ? this.form.querySelector(".window-content") : this.form;
    for (const input of contentEl.querySelectorAll("input[type=image]")) {
      input.disabled = disabled; // By specification, these are not included in a HTMLFormControlsCollection
    }
    for (const img of contentEl.querySelectorAll("img[data-edit]")) {
      img.classList.toggle("disabled", disabled);
    }
  }
}
