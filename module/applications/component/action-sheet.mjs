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
    frame: null,
  };

  /**
   * @internal
   * @hidden
   */
  get abortSignal() {
    return this.#controllers.content?.signal;
  }

  /** @type {pf1.components.Action} */
  get action() {
    return this.document;
  }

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
    dragDrop: [
      {
        dragSelector: "li.conditional",
        dropSelector: 'div[data-tab="conditionals"]',
      },
    ],
    actions: {
      use: this._onUse,

      // Document
      copyUuid: { handler: this.#onCopyUuid, buttons: [0, 2] },
      editImage: this._onEditImage,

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
    form: {
      template: "systems/pf1/templates/apps/action-sheet.hbs",
      scrollable: [".tab.activation", ".tab.action", ".tab.misc", ".tab.conditionals", ".tab.description"],
      templates: [
        "systems/pf1/templates/apps/action/activation.hbs",
        "systems/pf1/templates/apps/action/action.hbs",
        "systems/pf1/templates/apps/action/template.hbs",
        "systems/pf1/templates/apps/action/targets.hbs",
        "systems/pf1/templates/apps/action/conditionals.hbs",
        "systems/pf1/templates/apps/action/notes.hbs",
        "systems/pf1/templates/internal/damage-type-visual.hbs",
      ],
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
          id: "activation",
          label: "PF1.Usage.Label",
        },
        {
          id: "action",
          label: "PF1.Action.one",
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
   * @hidden
   * @override
   */
  get title() {
    const actor = this.actor;
    if (actor) return `${this.item.name}: ${this.action.name} – ${actor.name}`;
    return `${this.item.name}: ${this.action.name}`;
  }

  /** @type {ItemPF} */
  get item() {
    return this.action.item;
  }

  /** @type {ActorPF} */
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
   */
  async _renderFrame(options) {
    this.#controllers.frame?.abort();
    this.#controllers.frame = new AbortController();

    const frame = await super._renderFrame(options);

    // Copy from DocumentSheet._renderFrame
    // Add document ID copy
    if (this.document.id) {
      const copyLabel = game.i18n.localize("SHEETS.CopyUuid");
      const copyId = `
        <button type="button" class="header-control fa-solid fa-passport icon" data-action="copyUuid"
                data-tooltip="${copyLabel}" aria-label="${copyLabel}"></button>
      `;
      this.window.close.insertAdjacentHTML("beforebegin", copyId);
    }

    return frame;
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
   * @hidden
   * @override
   */
  async _prepareContext(options) {
    const action = this.action;
    const item = this.item;
    const actor = this.actor;

    const editable = this.isEditable;

    const source = action._source; // Source data

    const context = {
      ...(await super._prepareContext(options)),
      config: pf1.config,
      editable,
      cssClass: editable ? "editable" : "locked",
      user: game.user,
      action, // Derived data
      source,
      fields: action.schema.fields,
      item,
      actor,
      img: action.img,
      damageTypes: pf1.registry.damageTypes.toObject(),
      rollData: action.getRollData(),
      choices: {
        measureTemplateTypes: pf1.utils.internal.getTemplateTypes(),
        areaExpansion: pf1.config.areaExpansion,
        targetDisposition: pf1.config.targetDisposition,
      },
    };

    // HACK: Fix ammo type pre-selection when undefined: selectOptions does not like undefined
    if (source.ammo?.type === undefined) {
      source.ammo ??= {};
      source.ammo.type = "";
    }

    // Action Details
    context.hasAttack = action.hasAttack;
    context.actionType = action.actionType;
    context.isHealing = context.actionType === "heal";
    context.hasDamage = action.hasDamage;
    context.isHarmful = context.hasDamage && action.actionType !== "heal";
    context.isHarmless = !context.isHarmful;
    context.isCombatManeuver = action.isCombatManeuver;
    context.canCrit = action.hasAttack && action.ability?.critRange > 0 && action.ability?.critMult > 1;
    // Can have crit and non-crit damage, or simply show them if they've been defined.
    context.hasCritDamage = context.canCrit || action.damage?.critParts?.length > 0;
    context.hasNonCritDamage = context.canCrit || action.damage?.nonCritParts?.length > 0;

    context.isCharged = action.isCharged;
    context.isSelfCharged = action.isSelfCharged;
    const chargedUsePeriods = new Set([...Object.keys(pf1.config.limitedUsePeriods), "charges"]);
    chargedUsePeriods.delete("single"); // Single is special
    context.choices.limitedUsePeriods = { ...pf1.config.limitedUsePeriods };
    if (!item.isPhysical) delete context.choices.limitedUsePeriods.single;
    context.showMaxChargeFormula = chargedUsePeriods.has(action.uses.self.per);
    if (action.hasRange) {
      context.canInputRange = ["ft", "mi", "spec"].includes(action.range.units);
      context.canInputMinRange = ["ft", "mi", "spec"].includes(action.range.minUnits);
      context.isRangeFormula = ["ft", "mi"].includes(action.range.units);
    }

    context.canInputDuration = !["", "turn", "inst", "perm", "seeText"].includes(action.duration?.units || "");

    // Action Details
    context.itemName = item.name;
    context.itemEnh = item.system.enh || 0;
    context.isSpell = item.type === "spell";
    if (context.isSpell) {
      context.usesSpellPoints = item.system.usesSpellPoints;
      context.standardSlots = !context.usesSpellPoints;
      if (!this.actor) {
        // Pretend this uses everything when not on an actor
        context.usesSpellPoints = true;
        context.standardSlots = true;
      }
    }
    context.defaultChargeFormula = item.getDefaultChargeFormula();
    context.owned = actor != null;
    context.parentOwned = actor != null;
    context.owner = item.isOwner;
    context.isGM = game.user.isGM;
    context.unchainedActionEconomy = game.settings.get("pf1", "unchainedActionEconomy");
    context.activation = action.activation;
    context.hasActivationType = context.activation.type;
    context.choices.abilityActivationTypes = context.unchainedActionEconomy
      ? pf1.config.abilityActivationTypes_unchained
      : pf1.config.abilityActivationTypes;

    // Activation types that don't benefit from activation cost field being shown
    context.costlessActivation = !context.activation.type || pf1.config.costlessActivation.has(context.activation.type);

    const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";

    // Add description
    const description = action.description;
    context.descriptionHTML = description
      ? await CONFIG.ux.TextEditor.enrichHTML(description, {
          secrets: context.owner,
          rollData: context.rollData,
          relativeTo: this.actor,
          evaluate: false,
        })
      : noDesc;

    // Show additional ranged properties
    context.showMaxRangeIncrements = action.range.units === "ft";

    // Prepare attack specific stuff
    if (item.type === "attack") {
      context.isWeaponAttack = item.system.subType === "weapon";
      context.isNaturalAttack = item.system.subType === "natural";
    }

    context.canUseAmmo = context.isNaturalAttack !== true && action.hasAttack;
    context.usesAmmo = !!action.ammo.type;
    context.inheritedAmmoType = item?.system.ammo?.type;

    if (context.usesAmmo) {
      context.inheritedMisfire = item?.system.ammo?.misfire ?? null;
    }

    if (context.canUseAmmo) {
      context.choices.ammoTypes = {
        none: game.i18n.localize("PF1.None"),
        "": game.i18n.format("PF1.InheritAs", {
          inherited: pf1.config.ammoTypes[context.inheritedAmmoType] || game.i18n.localize("PF1.None"),
        }),
        ...pf1.config.ammoTypes,
      };
    }

    // Add distance units
    context.choices.distanceUnits = foundry.utils.deepClone(pf1.config.distanceUnits);
    delete context.choices.distanceUnits.none; // same as empty selection
    // Set whether to show minimum range input
    context.minRangeAvailable = ["reach", "ft", "mi", "seeText"].includes(action.range.units);

    // Prepare stuff for actions with conditionals
    if (context.action.conditionals?.size) {
      context.conditionals = [...action.conditionals].map((c) => ({ ...c, _id: c.id }));
      const targets = action.getConditionalTargets();
      context.conditionalTargets = targets;
      context.hasConditionalTargets = !foundry.utils.isEmpty(targets);
      for (const conditional of context.conditionals) {
        if (!conditional.modifiers?.size) continue;
        conditional.modifiers = [...conditional.modifiers].map((m) => ({ ...m, _id: m.id }));
        for (const modifier of conditional.modifiers) {
          modifier.targets = targets;
          modifier.targetEntry = targets[modifier.target];
          modifier.subTargets = modifier.targetEntry?.choices;
          modifier.conditionalModifierTypes = action.getConditionalModifierTypes(modifier.target);
          modifier.conditionalCritical = action.getConditionalCritical(modifier.target);

          // Damage type supporting data
          modifier.damage = new pf1.models.action.DamagePartModel({ types: modifier.damageType });
        }
      }
    }

    context.isRanged = action.isRanged;
    context.isPureRanged = context.isRanged && action.actionType !== "twak";

    // Can hold (attacks & weapons only and only if they have attack rolls that aren't natural attacks or pure ranged attacks)
    context.canHold = action.hasAttack && context.isNaturalAttack !== true && !context.isPureRanged;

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
    context.choices ??= {};
    context.hasKeyAbility = this.item?.type === "spell";
    const keyAbility = this.item?.spellbook?.ability;
    const keyAbilityLabel = pf1.config.abilities[keyAbility];

    context.choices.ability = {
      _key: game.i18n.format(keyAbility ? "PF1.AbilityScore.KeyRef" : "PF1.AbilityScore.Key", {
        ability: keyAbilityLabel,
      }),
      ...pf1.config.abilities,
    };

    context.choices.attackAbility = {
      _key: game.i18n.format(keyAbility ? "PF1.AbilityScore.KeyRef" : "PF1.AbilityScore.Key", {
        ability: keyAbilityLabel,
      }),
      _default: game.i18n.format("PF1.DefaultRef", {
        value: pf1.config.abilities[action._defaultAttackAbility] || game.i18n.localize("PF1.None"),
      }),
      ...pf1.config.abilities,
    };

    context.choices.damageAbility = {
      _key: game.i18n.format(keyAbility ? "PF1.AbilityScore.KeyRef" : "PF1.AbilityScore.Key", {
        ability: keyAbilityLabel,
      }),
      _default: game.i18n.format("PF1.DefaultRef", {
        value: pf1.config.abilities[action._defaultDamageAbility] || game.i18n.localize("PF1.None"),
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
      Object.entries(pf1.config.extraAttacks).map(([key, { label }]) => [key, label])
    );

    context.extraAttacksConfig = { ...pf1.config.extraAttacks[action.extraAttacks?.type] };
    context.extraAttacksConfig.allowCustom = context.extraAttacksConfig.manual || context.extraAttacksConfig.formula;

    // Pre-localize choices and feed Field
    context.maneuverTypes = pf1.registry.actions.maneuver.getLabels({ sort: true });

    return context;
  }

  _prepareAlignments() {
    const alignments = this.action.alignments ?? {};

    const choices = {};

    for (const type of Object.keys(pf1.config.damageResistances)) {
      choices[type] = {
        id: type,
        label: pf1.config.damageResistances[type],
        value: alignments[type],
      };
    }

    return choices;
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controllers.content?.abort();
    this.#controllers.content = new AbortController();

    const editable = this.isEditable;

    const html = this.element.querySelector(".window-content");
  }

  /**
   * Non-action button clicks
   *
   * @protected
   * @hidden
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
      (o) => o instanceof pf1.applications.MaterialSelector && o.name === name && o.document === this.action
    );
    app ??= new pf1.applications.MaterialSelector({ name, document: this.action });
    app.render({ force: true, focus: true });
  }

  /**
   * @hidden
   * @override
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
   * @hidden
   * @override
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

        // Check targets and other fields for valid values, reset if necessary
        for (const modifier of conditional.modifiers ?? []) {
          if (!(modifier.target in targets)) {
            delete modifier.target;
          }
          if (modifier.subTarget) {
            const choices = targets?.[modifier.target]?.choices;
            if (!choices) delete modifier.subTarget;
            else if (!(modifier.subTarget in choices)) delete modifier.subTarget;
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

        await pf1.components.ItemConditional.create(conditional, { parent: this.action });
      }
    }
  }

  /**
   * Handle dropping content-linkable data to `<textarea>` or text `<input>`
   *
   * @internal
   * @param {DragEvent} event
   * @param {object} dropData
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    // We want to skip the dialog if the note is empty
    const effectiveSkipDialog = toDeleteNote?.length === 0 || (event.shiftKey ? !skipDialogSetting : skipDialogSetting);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: {
            title: game.i18n.format("PF1.CardNotes.Delete.Title"),
            icon: "fa-solid fa-trash",
          },
          classes: ["pf1", "delete-prompt", "delete-card-note"],
          content: `<p>${game.i18n.format("PF1.CardNotes.Delete.Confirm", { item: this.action.name })}</p><blockquote>${toDeleteNote}</blockquote>`,
          modal: true, // Require dialog to be resolved
        });

    if (confirmed) this.action.update(updateData);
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

    return pf1.components.ItemConditional.create([{}], { parent: this.action });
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = isEmpty || (event.shiftKey ? !skipDialogSetting : skipDialogSetting);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: {
            title: game.i18n.format("PF1.Conditionals.Delete.Title", {
              conditional: conditional.name ?? game.i18n.localize("PF1.Unknown"),
            }),
            icon: "fa-solid fa-trash",
          },
          classes: ["pf1", "delete-prompt", "delete-change"],
          content: `<p>${game.i18n.format("PF1.Conditionals.Delete.Confirm", { item: this.item.name })}</p>`,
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
    /** @type {pf1.components.ItemConditional} */
    const conditional = this.action.conditionals.get(conditionalId);

    return pf1.components.ItemConditionalModifier.create([{}], { parent: conditional });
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

    // TODO (#3392): this logic is repeated a lot and could be refactored
    /** @type {boolean} */
    const skipDialogSetting = game.settings.get("pf1", "skipDestructivePrompts");
    const effectiveSkipDialog = modifier.isEmpty || (event.shiftKey ? !skipDialogSetting : skipDialogSetting);
    const confirmed = effectiveSkipDialog
      ? true
      : await foundry.applications.api.DialogV2.confirm({
          window: {
            title: game.i18n.format("PF1.Conditionals.Modifiers.Delete.Title", {
              conditional: conditional.name ?? game.i18n.localize("PF1.Unknown"),
            }),
            icon: "fa-solid fa-trash",
          },
          classes: ["pf1", "delete-prompt", "delete-change"],
          content: `<p>${game.i18n.format("PF1.Conditionals.Modifiers.Delete.Confirm", { item: this.item.name })}</p>`,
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
        }
      );
      return app.render(true);
    }

    // Check for conditional damage
    const modfifierEl = target.closest("[data-modifier]");
    if (modfifierEl) {
      const { conditional: conditionalId, modifier: modifierId } = modfifierEl.dataset;

      /** @type {ItemConditional} */
      const conditional = this.action.conditionals.get(conditionalId);

      /** @type {ItemConditionalModifier} */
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
   * @param target
   * @param {Event} event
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
    const label = game.i18n.localize(this.document.constructor.metadata.label);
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

    // Handle conditionals array, merging incomplete data with old data
    if (formData.conditionals) {
      // Preserve arrays
      // Convert {0:{}} to [{}] keeping order of keys
      const preserveArray = (obj) =>
        Object.entries(obj ?? {})
          .sort(([k0], [k1]) => k0 - k1)
          .map(([_, data]) => data);

      // Convert to arrays and merge old data
      // mergeObject() does not do deep merging into arrays, so this is somewhat manual
      const oldConds = oldData.conditionals ?? [];
      const conditionals = preserveArray(formData.conditionals);
      for (let ci = 0; ci < conditionals.length; ci++) {
        const c = conditionals[ci];
        c.modifiers = preserveArray(c.modifiers);

        const oldC = oldConds[ci];
        for (let mi = 0; mi < c.modifiers.length; mi++) {
          const m = c.modifiers[mi];
          const oldM = oldC.modifiers[mi];

          c.modifiers[mi] = foundry.utils.mergeObject(oldM, m);
        }
        conditionals[ci] = foundry.utils.mergeObject(oldC, c);
      }

      formData.conditionals = conditionals;
    }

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
    this.#controllers.frame?.abort();
    this.#controllers.frame = null;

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
    let editable = this.options.editable !== false && item.isOwner;
    if (item.pack) {
      const pack = game.packs.get(item.pack);
      if (pack.locked) editable = false;
    }
    return editable;
  }
}
