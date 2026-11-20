import { RollPF } from "@dice/roll.mjs";
import { NoAutocomplete } from "@app/mixins/no-autocomplete.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Action Dialog
 *
 * @hideconstructor
 */
export class ActionDialog extends HandlebarsApplicationMixin(NoAutocomplete(ApplicationV2)) {
  #resolvers = Promise.withResolvers();

  get promise() {
    return this.#resolvers.promise;
  }

  /** @type {AbortController} */
  #controller;

  /** @hidden */
  static DEFAULT_OPTIONS = {
    tag: "form",
    id: "action-dialog-{id}",
    classes: ["pf1", "action-dialog", "standard-form"],
    window: {
      icon: "pf-icon pf-crossed-swords",
    },
    position: {
      width: 520,
    },
    form: {
      closeOnSubmit: true,
      submitOnChange: false,
    },
    actions: {
      singleAttack: this._onResolveAttack,
      fullAttack: this._onResolveAttack,
      openAmmoSelect: this._onOpenAmmoMenu,
      selectAmmo: this._onSelectAmmo,
      setDefaultAmmo: this._onSetDefaultAmmo,
      setAllAmmo: this._onSetAllAmmo,
      journal: this._onOpenJournal,
    },
  };

  /** @hidden */
  static PARTS = {
    main: {
      template: "systems/pf1/templates/apps/action-dialog.hbs",
    },
    footer: {
      template: "templates/generic/form-footer.hbs",
    },
  };

  /**
   * @override
   * @param {object} options - Application options
   * @param {pf1.components.ActionUse} options.actionUse - Action Use instance
   * @param {object} _oldOptions - DEPRECATED
   */
  constructor(options, _oldOptions) {
    if (_oldOptions) {
      foundry.utils.logCompatibilityWarning("AttackDialog parameters have changed for AppV2 compatibility.", {
        since: "PF1 v12",
        until: "PF1 v13",
      });
      _oldOptions.actionUse = options;
      options = _oldOptions;
    }

    super(options);

    this._initialize();
  }

  /**
   * @override
   * @hidden
   */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);

    options.uniqueId = options.actionUse.action.uuid.replaceAll(".", "-");

    return options;
  }

  /**
   * @override
   * @hidden
   */
  get title() {
    const action = this.action,
      item = action.item,
      actor = action.actor;

    if (actor) return `${action.name} (${item.name}) – ${actor.name}`;
    return `${action.name} (${item.name})`;
  }

  /** @type {pf1.components.ActionUseData} */
  get shared() {
    return this.actionUse.shared;
  }

  /** @type {pf1.components.ActionUse} */
  get actionUse() {
    return this.options.actionUse;
  }

  /** @type {pf1.models.components.Action} */
  get action() {
    return this.actionUse.action;
  }

  /**  @type {pf1.documents.ItemPF | void} */
  get item() {
    return this.actionUse.item;
  }

  /** @type {pf1.documents.ActorPF} */
  get actor() {
    return this.actionUse.actor;
  }

  get object() {
    foundry.utils.logCompatibilityWarning("AttackDialog#object is deprecated in favor of AttackDialog#action", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.action;
  }

  /** @type {pf1.components.AttackInstance[]} */
  get attacks() {
    return this.shared.attacks;
  }

  /**
   * Initialize data
   *
   * @hidden
   * @internal
   */
  _initialize() {
    const action = this.action;
    const shared = this.shared;

    /**
     * Distance between the token and the first target in the measure unit.
     *
     * @type {number | undefined}
     */
    let tokenTargetDistance;
    const target = game.user.targets.first();

    if (target) {
      const targetPos = target.getOccupiedCells();
      const tokenPos = this.shared.token.object.getOccupiedCells();

      // Find the shortest path between the token and the target
      tokenTargetDistance = 0;
      for (const sPos of tokenPos) {
        for (const tPos of targetPos) {
          const d = canvas.grid.measurePath([sPos, tPos]).distance;

          if (d < tokenTargetDistance || tokenTargetDistance === 0) tokenTargetDistance = d;
          if (tokenTargetDistance < 0) break;
        }
      }

      // Disable PBS if target is too far away
      if (tokenTargetDistance > 30) {
        this.shared.config.pointBlankShot = false;
      }
    }

    Object.defineProperties(this, {
      rollData: {
        value: shared.rollData,
        enumerable: false,
        configurable: false,
        writable: false,
      },
      base: {
        value: Object.create(null),
        enumerable: false,
        configurable: false,
        writable: false,
      },
      conditionals: {
        value: Object.create(null),
        enumerable: false,
        configurable: false,
        writable: false,
      },
      ammoUsage: {
        value: Object.create(null),
        enumerable: false,
        configurable: false,
        writable: false,
      },
    });

    this.base.cl = this.rollData.cl ?? 0;
    this.base.sl = this.rollData.sl ?? 0;

    this.refreshSkipped();
    this.refreshAmmoUsage();
    this.initAttacks();

    this.features = new Set(this.actor?.changeFlags).intersection(pf1.config.attackFlags);

    const { config } = this.shared;

    config.damageAbilityMultiplier ??= this.damageMult;

    const maxIncrement = action.range.maxIncrements;
    if (this.shared.overrides.rangeIncrement === undefined && maxIncrement > 1 && target) {
      const increment = action.getRange({ type: "single", rollData: shared.rollData });
      if (increment > 0) {
        const incr = Math.min(Math.ceil(tokenTargetDistance / increment), maxIncrement);
        this.shared.config.rangeIncrement = incr;
      }
    }

    for (const conditional of action.conditionals) {
      this.conditionals[conditional.id] = {
        enabled: conditional.default === true,
        conditional,
      };
    }

    if (config.haste) this._toggleExtraAttack("haste", true);
    if (config.manyshot) this._toggleExtraAttack("manyshot", true);
    if (config.rapidShot) this._toggleExtraAttack("rapidShot", true);

    this._refreshAttackBonuses();
  }

  /** @type {number | null} */
  get damageMult() {
    let damageMult = this.shared.config.damageAbilityMultiplier;

    const isNatural = this.item?.subType === "natural";
    if (isNatural) {
      damageMult ??= 1;
      const isPrimaryAttack = this.shared.config.primaryAttack;
      if (!isPrimaryAttack) {
        damageMult = this.action.naturalAttack.secondary.damageMult ?? 0.5;
      }
    }

    return damageMult;
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(_options) {
    const action = this.action,
      item = action.item;

    const rollData = this.rollData;

    const hasAttack = action.hasAttack;
    const hasDamage = action.hasDamage;

    /** @type {Record<string, {value:boolean,enabled:boolean,disabled:boolean}>} */
    const features = Object.create(null);
    for (const f of pf1.config.attackFlags) {
      features[f] = {
        value: this.shared.config[f] ?? false,
        enabled: this.features.has(f),
        disabled: false,
      };

      switch (f) {
        case "piranhaStrike":
          if (this.item.system.capabilities?.finesse !== true) features[f].enabled = false;
          if (!this.action.hasDamage) features[f].enabled = false;
          break;
        case "deadlyAim":
          if (this.action.isRanged !== true) features[f].enabled = false;
          if (!this.action.hasDamage) features[f].enabled = false;
          break;
        case "powerAttack":
          if (this.action.isRanged) features[f].enabled = false;
          if (!this.action.hasDamage) features[f].enabled = false;
          break;
        case "haste":
          // Incompatible action types
          if (!pf1.config.physicalActionTypes.has(this.action.actionType))
            features[f].enabled = false;
          // No iteratives
          else if (pf1.config.extraAttacks[this.action.extraAttacks.type]?.iteratives !== true)
            features[f].enabled = false;
          break;
      }
    }

    // Circumstantial features
    for (const f of pf1.config.circumstantialAttackFlags) {
      features[f] = {
        value: this.shared.config[f] ?? false,
        enabled: this.features.has(f),
        disabled: false,
      };
    }

    const { fields } = foundry.data;

    const context = {
      id: this.id,
      data: rollData,
      item,
      action,
      config: pf1.config,
      hasAttack,
      hasDamage,
      hasDamageAbility: hasDamage && !!action.ability?.damage,
      isNaturalAttack: item.system.subType === "natural",
      isWeaponAttack: item.system.subType === "weapon",
      isRanged: action.isRanged,
      isThrown: this.action.actionType === "twak",
      isMelee: !action.isRanged,
      isPhysicalAction: pf1.config.physicalActionTypes.has(action.actionType),
      isMeleeWeaponAttackAction: action.actionType === "mwak",
      isRangedWeaponAttackAction: action.isRanged && !action.isCombatManeuver,
      isAttack: item.type === "attack",
      isWeapon: item.type === "weapon",
      isSpell: item.type === "spell",
      isFeat: item.type === "feat",
      isHealing: action.isHealing,
      hasTemplate: action.hasTemplate,
      attacks: this.attacks,
      draft: this.shared.config,
      features,
      usesAmmo: this.actionUse.usesAmmo,
      ammo: this.ammoUsage,
      maxIncrement: this.action.range.maxIncrements || 1,
      fields: {
        number: new fields.NumberField(),
        boolean: new fields.BooleanField(),
      },
      canMultiAttack:
        this.attacks.length > 1
        || this.features.has("haste")
        || this.features.has("rapidShot")
        || this.features.has("manyshot"),
      flags: {
        misc: {
          label: "PF1.Misc.Label",
          entries: [],
          empty: true,
        },
        feats: {
          label: "PF1.Subtypes.Item.feat.feat.many",
          entries: [],
          empty: false,
        },
        conditionals: {
          label: "PF1.Conditionals.many",
          entries: [],
          empty: false,
        },
      },
      choices: {
        messageModes: { ...CONFIG.ChatMessage.modes },
      },
    };

    // Disable IC as message mode choice
    delete context.choices.messageModes.ic;

    if (context.maxIncrement > 1) {
      context.rangePenalty = this.shared.config.rangePenalty; // Manual penalty
      context.rangePenaltyPlaceholder = this.actionUse.getRangePenalty();
    }

    context.isPureRanged = context.isRanged && !context.isThrown;
    const canHold = !context.isPureRanged && (context.isAttack || context.isWeapon) && !context.isNaturalAttack;
    const held = this.action.held;
    const heldMult = this.shared.config.held || held;
    context.held = {
      inheritable: canHold,
      configurable: canHold,
      mult: pf1.config.abilityDamageHeldMultipliers[heldMult] ?? 1,
      inherit: pf1.config.weaponHoldTypes[held],
    };

    // Link associated compendiums if any
    if (action.maneuverType) {
      context.journal = pf1.registry.actions.maneuver.get(action.maneuverType)?.journal;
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

    switch (partId) {
      case "main":
        this._prepareMainContext(context, options);
        break;
      case "footer":
        this._prepareFooterContext(context, options);
        break;
    }

    return context;
  }

  /**
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareMainContext(context, options) {
    context.attackChoices = Object.fromEntries(this.attacks.map((atk, idx) => [idx, atk.label]));

    context.touchToggle = this.action.touch === true || this.item.subType === "firearm" || this.item.system.weaponGroups?.standard?.has("firearms");

    this._prepareFlags(context, options);
  }

  static DEFAULT_FULL_ATTACK = true;

  /**
   * @hidden
   * @internal
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   */
  _prepareFooterContext(context, options) {
    const defaultFull = this.constructor.DEFAULT_FULL_ATTACK ?? true;

    context.buttons = [];
    if (context.hasAttack) {
      context.buttons.push(
        {
          type: defaultFull ? "button" : "submit",
          label: "PF1.SingleAttack",
          action: "singleAttack",
          class: "use single",
        },
        {
          type: defaultFull ? "submit" : "button",
          label: "PF1.FullAttack",
          action: "fullAttack",
          class: "use full",
        },
      );
    }
    else {
      context.buttons.push({
        type: "submit",
        label: "PF1.Use.Verb",
        action: "fullAttack",
        class: "use full",
      });
    }
  }

  /**
   * Misc, feat, and conditional flags
   *
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param options
   */
  _prepareFlags(context, options) {
    const { features } = context;

    // Miscellaneous
    const misc = context.flags.misc.entries;

    if (context.isMelee && context.hasAttack) {
      misc.push({
        id: "flanking",
        label: "PF1.Flanking",
        name: "config.flanking",
        value: features.flanking.value,
        css: "flag",
      },
      {
        id: "charge",
        label: "PF1.Charge.one",
        name: "config.charge",
        value: features.charge.value,
        css: "flag",
      },
      {
        id: "highGround",
        label: "PF1.HighGround",
        name: "config.highGround",
        value: features.highGround.value,
        css: "flag",
      });
    }

    if (context.hasAttack && features.haste.enabled) {
      misc.push({
        id: "haste",
        label: "PF1.ChangeFlags.haste",
        name: "config.haste",
        value: features.haste.value,
        css: "flag",
      });
    }

    if (context.hasAttack && context.touchToggle) {
      misc.push({
        id: "touch",
        label: "PF1.TouchAttackShort",
        name: "config.touch",
        value: context.draft.touch,
        css: "flag",
      });
    }

    if (context.isNaturalAttack) {
      misc.push({
        id: "primaryAttack",
        label: "PF1.NaturalAttack.Primary",
        name: "config.primaryAttack",
        value: context.draft.primaryAttack,
        css: "flag",
      });
    }

    // Feats
    const feats = context.flags.feats.entries;

    if (context.isMelee && context.hasDamage && context.isPhysicalAction) {
      if (features.powerAttack.enabled) {
        feats.push({
          id: "powerAttack",
          label: "PF1.ChangeFlags.powerAttack",
          name: "config.powerAttack",
          value: features.powerAttack.value,
          css: "flag",
        });
      }
      else if (features.piranhaStrike.enabled) {
        feats.push({
          id: "piranhaStrike",
          label: "PF1.ChangeFlags.piranhaStrike",
          name: "config.piranhaStrike",
          value: features.piranhaStrike.value,
          css: "flag",
        });
      }
    }

    if (context.isRanged && context.hasAttack) {
      if (context.isPhysicalAction) {
        if (features.deadlyAim.enabled && context.hasDamage) {
          feats.push({
            id: "deadlyAim",
            label: "PF1.ChangeFlags.deadlyAim",
            name: "config.deadlyAim",
            value: features.deadlyAim.value,
            css: "flag",
          });
        }
        if (features.manyshot.enabled) {
          feats.push({
            id: "manyshot",
            label: "PF1.ChangeFlags.manyshot",
            name: "config.manyshot",
            value: features.manyshot.value,
            css: "flag",
          });
        }
        if (features.rapidShot.enabled) {
          feats.push({
            id: "rapidShot",
            label: "PF1.ChangeFlags.rapidShot",
            name: "config.rapidShot",
            value: features.rapidShot.value,
            css: "flag",
          });
        }
      }

      if (features.pointBlankShot.enabled) {
        feats.push({
          id: "pointBlankShot",
          label: "PF1.ChangeFlags.pointBlankShot",
          name: "config.pointBlankShot",
          value: features.pointBlankShot.value,
          disabled: features.pointBlankShot.disabled,
          css: "flag",
        });
      }
    }

    // Conditionals
    const conds = context.flags.conditionals.entries;

    for (const [id, { enabled, conditional }] of Object.entries(this.conditionals)) {
      conds.push({
        id,
        label: conditional.name || id,
        name: `conditionals.${id}`,
        value: enabled,
        disabled: false,
        css: "conditional",
      });
    }
  }

  /**
   * @override
   * @hidden
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    /** @type {HTMLElement} */
    const html = this.window.content;

    /** @type {HTMLElement} */
    const footer = html.querySelector("footer");

    footer.addEventListener("pointerenter", this._onPointerEnter.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });

    footer.addEventListener("pointerleave", this._onPointerLeave.bind(this), {
      signal: this.#controller.signal,
      passive: true,
      capture: true,
    });

    this.element.addEventListener("click", this._unfocusElements.bind(this), {
      passive: true,
      signal: this.#controller?.signal,
    });

    this.element.addEventListener("toggle", this._onTogglePopover.bind(this), {
      passive: true,
      signal: this.#controller?.signal,
    });
  }

  /**
   * @override
   * @hidden
   */
  _preSyncPartState(partId, newElement, priorElement, state) {
    super._preSyncPartState(partId, newElement, priorElement, state);

    if (state.focus) return;

    // Hack for <range-picker>
    const activeElement = document.activeElement;
    if (!priorElement?.contains(activeElement)) return;

    const picker = activeElement.parentElement;
    if (picker.tagName === "RANGE-PICKER") {
      state.focus = `[name="${picker.name}"] ${activeElement.tagName}[type="${activeElement.type}"]`;
    }
  }

  /**
   * Pointer Enter event delegate
   *
   * @hidden
   * @internal
   * @param {PointerEvent} event
   */
  _onPointerEnter(event) {
    const target = event.target;

    if (target.dataset.action === "singleAttack") {
      this._visualizeExtraAttacks();
    }
  }

  /**
   * Pointer Leave event delegate
   *
   * @hidden
   * @internal
   * @param {PointerEvent} event
   */
  _onPointerLeave(event) {
    const target = event.target;

    if (target.dataset.action === "singleAttack") {
      this._resetExtraAttackVisualization();
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} formConfig
   * @param {PointerEvent} event
   */
  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);

    const target = event.target;

    switch (target.tagName) {
      case "SELECT": {
        let value = target.options[target.selectedIndex].value;
        if (target.dataset.dtype === "Number") value = value ? parseFloat(value) : null;
        this.shared.config[target.name] = value;
        switch (target.name) {
          case "skipAttacks":
            this.refreshSkipped();
            this.refreshAmmoUsage();
            break;
        }
        break;
      }
      case "RANGE-PICKER":
        this._onChangeAttribute(event, target);
        break;
      case "INPUT":
        if (target.classList.contains("attribute")) {
          this._onChangeAttribute(event, target);
        }
        else if (target.classList.contains("flag")) {
          this._onToggleFlag(event, target);
        }
        else if (target.classList.contains("conditional")) {
          this._onToggleConditional(event, target);
        }
        break;
    }

    this._refreshAttackBonuses();

    this.actionUse._validate();

    this.render({ parts: ["main"] });
  }

  /**
   * Visualize Extra Attacks State
   *
   * Dim extra attacks when hovering single attack button
   */
  _visualizeExtraAttacks() {
    const html = this.window.content;
    const attacksEl = html.querySelector(".attacks");
    for (const el of attacksEl.querySelectorAll(".attack[data-index]")) {
      const index = parseInt(el.dataset.index);

      el.classList.toggle("disabled", index !== this.shared.config.skipAttacks);
    }
  }

  /**
   * Reset Extra Attacks Visualization
   *
   * Undim extra attacks when single attack button hover ends
   */
  _resetExtraAttackVisualization() {
    const html = this.window.content;
    const attacksEl = html.querySelector(".attacks");
    for (const el of attacksEl.querySelectorAll(".attack[data-index]")) {
      const index = parseInt(el.dataset.index);

      if (index > this.shared.config.skipAttacks) {
        el.classList.remove("disabled");
      }
    }
  }

  /**
   * Toggle Flag
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  _onToggleFlag(event, target) {
    event.preventDefault();

    const [scope, flagId] = target.name.split(".", 2);
    if (scope !== "config") throw new Error(`Invalid scope: "#${scope}"`);

    // Disallow toggling flags for unowned features
    if (pf1.config.attackFlags.has(flagId) && !this.features.has(flagId)) {
      console.warn(flagId, "is attack flag but you don't have it");
      return;
    }

    this.shared.config[flagId] = target.checked === true;

    // Add or remove haste, rapid-shot or manyshot attack
    switch (flagId) {
      case "haste":
      case "rapidShot":
      case "manyshot":
        this._toggleExtraAttack(flagId, target.checked);
        break;
      case "primaryAttack":
        // Update damage mult to match primary/secondary default
        this.shared.config.damageAbilityMultiplier = this.damageMult;
        break;
    }
  }

  LABELS = {
    haste: _loc("PF1.ChangeFlags.haste"),
    rapidShot: _loc("PF1.ChangeFlags.rapidShot"),
    manyshot: _loc("PF1.ChangeFlags.manyshot"),
  };

  _toggleExtraAttack(type, enabled = true) {
    if (enabled) {
      const types = new Set(Object.keys(this.LABELS));

      // Correlate manyshot with the first attack, add place the others after
      // Final order should always result in manyshot -> rapishot -> haste with this setup
      let place = 1;
      switch (type) {
        case "rapidShot":
          types.delete("haste"); // Rapid shot can be in front of haste
        // eslint-disable-next-line no-fallthrough
        case "haste":
          // Push place backwards with haste and rapidshot if other choices are present
          while (types.has(this.attacks[place]?.type)) place++;
          break;
      }

      const attack = new pf1.components.AttackInstance(this.LABELS[type], { abstract: true, type });
      attack.bonus = 0;
      this.attacks.splice(place, 0, attack);
      this.setAttackAmmo(place, this.action.item.system.ammo?.default);
    }
    else {
      this.attacks.findSplice((o) => o.type === type);
    }

    this.refreshSkipped();
  }

  /**
   * Toggle Conditional
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  _onToggleConditional(event, target) {
    event.preventDefault();

    const [scope, conditionalId] = target.name.split(".", 2);
    if (scope !== "conditionals") throw new Error(`Invalid scope: "${scope}"`);

    this.conditionals[conditionalId].enabled = target.checked === true;

    // TODO: Apply conditionals to attack bonuses
    // this.render();
  }

  // TODO: Use only one tracker
  #activeAmmo;
  #activeAmmoMenu;
  /**
   * Open Ammo Select Menu
   *
   * @private
   * @this {ActionDialog}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onOpenAmmoMenu(event, target) {
    event.preventDefault();

    /** @type {HTMLElement} */
    const menu = target.parentElement.querySelector("ul.ammo-list");

    const isOpen = menu.togglePopover({ source: target });

    // Set popover position if browser doesn't support anchor positioning (e.g. Firefox 147)
    if (isOpen && !CSS.supports("top", "anchor(bottom)")) {
      const rect = target.getBoundingClientRect();
      menu.style.position = "absolute";
      menu.style.top = `${rect.bottom + scrollY}px`;
      menu.style.left = `${rect.left + scrollX}px`;
    }
  }

  /**
   * Unfocus Elements
   *
   * This is called by every click to ensure ammo selection is closed.
   *
   * @param {PointerEvent} event
   */
  _unfocusElements(event) {
    if (!event.cancelable) return; // Was cancelled

    const target = event.target;
    const actionButton = target.closest("[data-action]");
    if (actionButton) return;

    this._onCloseAmmoMenu(event);
  }

  /**
   * @private
   */
  _onCloseAmmoMenu() {
    this.#activeAmmoMenu?.togglePopover(false);
  }

  /**
   * Handle Popover (Ammo Menu) Toggling
   *
   * @param {ToggleEvent} event
   */
  _onTogglePopover(event) {
    switch (event.newState) {
      case "open":
        event.source.classList.add("focus");
        this.#activeAmmoMenu = event.target;
        this.#activeAmmo = event.source;
        event.target.style.cssText += `--width: ${event.target.clientWidth}px`;
        break;
      case "closed":
        this.#activeAmmo?.classList.remove("focus");
        this.#activeAmmo = null;
        this.#activeAmmoMenu = null;
        break;
    }
  }

  /**
   * Select Ammo
   *
   * @private
   * @this {ActionDialog}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onSelectAmmo(event, target) {
    event.preventDefault();

    const ammoId = target.closest(".ammo-item[data-ammo-id]").dataset.ammoId;
    const attackIndex = parseInt(target.closest(".attack[data-index]").dataset.index);

    // Set ammo
    this.setAttackAmmo(attackIndex, ammoId === "null" ? null : ammoId);

    this.render({ parts: ["main"] }); // Unnecessary?
  }

  /**
   * Ammo Control
   *
   * @private
   * @this {ActionDialog}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSetDefaultAmmo(event, target) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const ammoId = target.closest(".ammo-item[data-ammo-id]").dataset.ammoId;

    if (ammoId === "null") {
      if (this.item.system.ammo?.default) {
        await this.item.update({ "system.ammo.default": _del });
        if (this.item.system.ammo?.default) return; // Failed to set ammo
      }
    }
    else {
      if (this.item.system.ammo?.default !== ammoId) {
        await this.item.update({ "system.ammo.default": ammoId });
        if (this.item.system.ammo?.default !== ammoId) return; // Failed to set ammo
      }
    }

    const ammoList = target.closest(".ammo-list");

    // Apply CSS class, since we can't do a render in here and keep the dropdown menu open
    for (const o of ammoList.querySelectorAll(".ammo-item")) {
      o.classList.remove("default");
    }

    const ammoItem = target.closest(".ammo-item");
    if (ammoId !== "null") ammoItem.classList.add("default");

    /** @type {pf1.documents.ItemPF<pf1.models.item.AmmoModel>} */
    const ammo = this.actor.items.get(ammoId);
    if (ammo)
      ui.notifications.success("PF1.Application.ActionUse.SetDefaultAmmo", {
        format: { ammo: ammo.name, item: this.item.name },
      });
    else {
      ui.notifications.success("PF1.Application.ActionUse.ClearDefaultAmmo", { format: { item: this.item.name } });
    }
  }

  /**
   * Ammo Control
   *
   * @private
   * @this {ActionDialog}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSetAllAmmo(event, target) {
    event.preventDefault();
    event.stopPropagation();

    const ammoId = target.closest(".ammo-item[data-ammo-id]").dataset.ammoId;

    for (let atkIndex = 0; atkIndex < this.attacks.length; atkIndex++) {
      this.setAttackAmmo(atkIndex, ammoId);
    }

    /** @type {pf1.documents.ItemPF<pf1.models.item.AmmoModel>} */
    const ammo = this.actor.items.get(ammoId);
    ui.notifications.success("PF1.Application.ActionUse.SetAllAmmo", {
      format: { ammo: ammo?.name || _loc("PF1.Application.ActionUse.NoAmmo") },
    });

    this.render({ parts: ["main"] });
  }

  /**
   * Change Attribute
   *
   * @todo Relabel
   *
   * @param {PointerEvent} event
   * @param {HTMLInputElement} target
   */
  _onChangeAttribute(event, target) {
    event.preventDefault();

    this.shared.config[target.name] = target.type === "number" ? target.valueAsNumber : target.value;

    // Also change roll data, if appropriate
    switch (target.name) {
      case "rangeIncrement":
        // Reset manual penalty if increment is adjusted
        this.shared.config.rangePenalty = undefined;
        break;
      case "clOffset":
        this.rollData.cl = this.base.cl + parseInt(target.value);
        break;
      case "slOffset":
        this.rollData.sl = this.base.sl + parseInt(target.value);
        break;
      case "damageAbilityMultiplier":
        foundry.utils.setProperty(this.rollData, "action.ability.damageMult", target.value);
        break;
      case "held":
        foundry.utils.setProperty(this.rollData, "action.held", target.value);
        break;
    }
  }

  refreshSkipped() {
    for (const [idx, atk] of this.attacks.entries()) {
      atk.skipped = idx < this.shared.config.skipAttacks;
    }
  }

  initAttacks() {
    const rollData = { ...this.rollData, fullAttack: 1 };

    for (const atk of this.attacks) {
      atk.bonus = 0;
      for (const bonus of atk.activeBonuses) {
        const roll = RollPF.safeRollSync(bonus, rollData, undefined, undefined, { minimize: true });
        atk.bonus += roll.total;
      }
    }

    // Set ammo usage; this resets the attack ammo association
    if (this.actionUse.usesAmmo) {
      const defaultAmmoId = this.action.item.system.ammo?.default;
      for (let a = 0; a < this.attacks.length; a++) {
        const ammoId = a.ammo?.id ?? defaultAmmoId;
        this.setAttackAmmo(a, ammoId);
      }
    }
  }

  _refreshAttackBonuses() {
    const rollData = this.shared.rollData;

    const attacks = this.attacks;

    // Base Bonus
    let totalBonus = 0;
    const sources = this.item.getAttackSources(this.action.id, { rollData });
    for (const src of sources) {
      /** @type {number | string}} */
      let value = src.value;
      if (typeof value === "string") {
        const roll = RollPF.safeRollSync(value, rollData, undefined, undefined, { minimize: true });
        value = roll.total;
      }
      totalBonus += value;
    }

    totalBonus -= this.actionUse.getRangePenalty();

    // TODO: Make these numbers configurable
    if (this.shared.config.pointBlankShot) totalBonus += 1;
    if (this.shared.config.flanking) totalBonus += 2;
    if (this.shared.config.highGround) totalBonus += 1;
    if (this.shared.config.charge) totalBonus += 2;
    if (this.shared.config.rapidShot) totalBonus += -2;

    const pa = this.actionUse.getPowerAttack();
    totalBonus += pa.attack;

    if (this.shared.config.attackBonus) {
      const bonusRoll = RollPF.safeRollSync(this.shared.config.attackBonus, rollData, undefined, undefined, { minimize: true });
      totalBonus += bonusRoll.total;
    }

    // Conditionals
    const condBonuses = new Int16Array(attacks.length);
    // Conditional modifiers
    const conds = this.action.conditionals.filter((c) => c.default && c.modifiers.find((sc) => sc.target === "attack"));
    for (const c of conds) {
      for (const cc of c.modifiers) {
        const bonusRoll = RollPF.safeRollSync(cc.formula, rollData, undefined, undefined, { minimize: true });
        if (bonusRoll.total === 0) continue;
        const atkIndex = Number(cc.subTarget?.match(/^attack\.(?<index>\d+)$/)?.groups.index);
        if (atkIndex in condBonuses) condBonuses[atkIndex] += bonusRoll.total;
      }
    }

    rollData.fullAttack = 1;

    // Tally
    for (const [i, atk] of attacks.entries()) {
      rollData.attackCount = i;
      atk.bonus = totalBonus + condBonuses[i];

      for (const bonus of atk.bonuses) {
        const roll = RollPF.safeRollSync(bonus.formula, rollData, undefined, undefined, { minimize: true });
        atk.bonus += roll.total;
      }

      delete rollData.attackCount;
    }
  }

  // Initializes ammo usage, which helps avoid being able to overuse ammo
  refreshAmmoUsage() {
    if (!this.actionUse.usesAmmo) return;

    // Init usage record
    for (const ammoData of this.actionUse.getAmmo()) {
      ammoData.used = 0;
      this.ammoUsage[ammoData.id] = ammoData;
    }

    const ammoCost = this.action.ammo.cost ?? 1;

    // Init actual usage
    for (const atk of this.attacks) {
      if (atk.skipped) continue;
      if (atk.ammo) {
        const ammoUsage = this.ammoUsage[atk.ammo.id];
        if (ammoUsage.abundant) continue;
        ammoUsage.used += ammoCost;
      }
    }
  }

  /**
   * Set ammo type attack at index
   *
   * @internal
   * @param {number} attackIndex
   * @param {string} ammoId
   */
  setAttackAmmo(attackIndex, ammoId = null) {
    if (!this.actionUse.usesAmmo) return;

    // Check if ammo exists
    if (!this.ammoUsage[ammoId]) ammoId = null;

    const ammoCost = this.action.ammo.cost ?? 1;

    const atk = this.attacks[attackIndex];

    const oldAbundant = this.action.actor?.items.get(atk.ammo?.id)?.system.abundant ?? false;
    const abundant = this.action.actor?.items.get(ammoId)?.system.abundant ?? false;

    // Remove old ammo usage
    if (!oldAbundant && atk.ammo) this.ammoUsage[atk.ammo.id].used -= ammoCost;

    // Don't allow overuse
    if (ammoId && !abundant) {
      const newUsage = this.ammoUsage[ammoId].used + ammoCost;
      if (newUsage > this.ammoUsage[ammoId].quantity) {
        // TODO: Print warning about not enough ammo
        ammoId = null;
      }
    }

    /// Set or clear selected ammo
    const availableAmmo = this.actionUse.getAmmo();
    atk.ammo = availableAmmo.find((o) => o.id === ammoId) ?? null;
    if (!atk.ammo) return;

    this.refreshAmmoUsage();
  }

  /**
   * Resolve Attack
   *
   * @private
   * @this {ActionDialog}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onResolveAttack(event, target) {
    event.preventDefault();

    const fullAttack = target.dataset.action === "fullAttack";

    const formData = new foundry.applications.ux.FormDataExtended(this.element).object;
    formData.fullAttack = fullAttack;

    foundry.utils.mergeObject(this.shared.config, formData);

    this.#resolvers.resolve(true);

    this.close();
  }

  /**
   * Opens associated journal if any.
   *
   * @private
   * @this {ActionDialog}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static _onOpenJournal(event, target) {
    event.preventDefault();

    const { compendiumEntry: journal } = target.dataset;
    if (!journal) throw new Error("No journal found");

    pf1.utils.openJournal(journal);
  }

  /**
   * @override
   * @hidden
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();

    this.#resolvers.resolve(false);
  }

  /**
   * @deprecated - In favor of {@link promise}, {@link wait()} and stanadard AppV2 features. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {Promise<AttackDialogResult | null>} - Attack configuration object or null if rejected
   */
  show() {
    foundry.utils.logCompatibilityWarning(
      "AttackDialog#show() is deprecated in favor of AttackDialog#promise, AttackDialog.wait(), and standard AppV2 features.",
      {
        since: "PF1 v12",
        until: "PF1 v13",
      },
    );

    this.render(true);

    return this.promise;
  }

  /**
   * Initialize application and wait for its result.
   *
   * This simply initializes the application with provided options, renders it and returns `app.promise`
   *
   * @param {pf1.components.ActionUse} actionUse - Action Use instance
   * @param {object} [options] - Application options
   * @returns {Promise<object | void>} - Resolved configuration, or void if cancelled.
   */
  static wait(actionUse, options = {}) {
    options.actionUse = actionUse;
    const app = new this(options);
    app.render({ force: true, focus: true });
    return app.promise;
  }

  /* ----- DEPRECATIONS ----- */

  /**
   * @deprecated - Use `shared.config` instead
   */
  get attributes() {
    foundry.utils.logCompatibilityWarning("ActionDialog#attributes is deprecated in favor of ActionUse#shared.config", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.shared.config;
  }
}
