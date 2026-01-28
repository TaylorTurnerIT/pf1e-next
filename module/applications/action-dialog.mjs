import { AttackInstance } from "@actionUse/action-use.mjs";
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
    classes: ["pf1-v2", "action-dialog", "standard-form"],
    window: {
      icon: "ra ra-crossed-swords",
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
   * @param {pf1.actionUse.ActionUse} options.actionUse - Action Use instance
   * @param {object} _oldOptions - @deprecated
   */
  constructor(options, _oldOptions) {
    if (_oldOptions) {
      foundry.utils.logCompatibilityWarning("AttackDialog parameters have changed for AppV2 compatibility.", {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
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

  /** @hidden */
  get title() {
    const action = this.action,
      item = action.item,
      actor = action.actor;

    if (actor) return `${action.name} (${item.name}) – ${actor.name}`;
    return `${action.name} (${item.name})`;
  }

  /** @type {SharedActionData} */
  get shared() {
    return this.actionUse.shared;
  }

  /** @type {pf1.actionUse.ActionUse} */
  get actionUse() {
    return this.options.actionUse;
  }

  /** @type {pf1.components.Action} */
  get action() {
    return this.actionUse.action;
  }

  /**  @type {ItemPF|undefined} */
  get item() {
    return this.actionUse.item;
  }

  /** @type {ActorPF} */
  get actor() {
    return this.actionUse.actor;
  }

  get object() {
    foundry.utils.logCompatibilityWarning("AttackDialog#object is deprecated in favor of AttackDialog#action", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.action;
  }

  /** @type {AttackInstance[]} */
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
    const item = this.item;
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
    }

    this.useOptions = {
      // TODO (#3500): powerAttack is shared by itself and Deadly Aim. Needs a better solution
      haste: this.actor.changeFlags.has("haste"),
      pointBlankShot: this.actor.changeFlags.has("pointBlankShot") && tokenTargetDistance <= 30,
      manyshot: this.actor.changeFlags.has("manyshot"),
      rapidShot: this.actor.changeFlags.has("rapidShot"),
      ...shared.useOptions,
    };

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
      attributes: {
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

    this.initAmmoUsage();
    this.initAttacks();

    const isNaturalAttack = action.item.subType === "natural",
      isPrimaryAttack = isNaturalAttack ? action.naturalAttack.primary !== false : true;

    const useOptions = this.useOptions;

    /** @type {Flags} */
    this.flags = {
      "power-attack": useOptions.powerAttack ?? false,
      "primary-attack": useOptions.primaryAttack ?? isPrimaryAttack,
      "cl-check": useOptions.clCheck ?? item?.system.clCheck === true,
      "measure-template": useOptions.measureTemplate ?? true,
      targets: useOptions.useTargets ?? true,
      "haste-attack": useOptions.haste,
      manyshot: useOptions.manyshot,
      "rapid-shot": useOptions.rapidShot,
      "point-blank-shot": useOptions.pointBlankShot,
      flanking: useOptions.flanking ?? false,
      highGround: useOptions.highGround ?? false,
      charge: useOptions.charge ?? false,
      touch: useOptions.touch ?? action.touch,
    };

    let damageMult = this.damageMult;
    if (useOptions.abilityMult != null) damageMult = useOptions.abilityMult;

    // Calculate distance between the actor and the first target, if any exists
    let rangeIncrement = Math.max(1, useOptions.rangeIncrement ?? 1);
    const rangeIncrementPenalty = useOptions.rangeIncrementPenalty
      ? Math.abs(useOptions.rangeIncrementPenalty ?? 2)
      : undefined;

    const maxIncrement = action.range.maxIncrements || 1;
    if (!useOptions.rangeIncrement && maxIncrement > 1 && target) {
      const increment = action.getRange({ type: "single", rollData: shared.rollData });
      if (increment > 0) {
        rangeIncrement = Math.min(Math.floor(tokenTargetDistance / increment), maxIncrement);
      }
    }

    Object.assign(this.attributes, {
      d20: this.rollData.d20 ?? "",
      "attack-bonus": "",
      "damage-bonus": "",
      "cl-offset": "0",
      "sl-offset": "0",
      rollMode: shared.rollMode || game.settings.get("core", "rollMode"),
      "damage-ability-multiplier": damageMult,
      "measure-template-count": shared.templateCount,
      held: useOptions.held ?? this.action.held,
      skipAttacks: 0,
      rangeIncrement,
      rangeIncrementPenalty,
      rangePenalty:
        useOptions.rangeIncrement && useOptions.rangeIncrementPenalty
          ? (rangeIncrement - 1) * rangeIncrementPenalty
          : undefined,
    });

    for (const conditional of action.conditionals) {
      this.conditionals[`conditionals.${conditional.id}`] = {
        enabled: conditional.default === true,
        conditional,
      };
    }

    if (useOptions.haste) this._toggleExtraAttack("haste-attack", true);
    if (useOptions.manyshot) this._toggleExtraAttack("manyshot", true);
    if (useOptions.rapidShot) this._toggleExtraAttack("rapid-shot", true);
  }

  /** @type {number|null} */
  get damageMult() {
    const rollData = this.rollData;

    let damageMult = rollData.action?.ability?.damageMult;

    const isNatural = this.item?.subType === "natural";
    if (isNatural) {
      damageMult ??= 1;
      const isPrimaryAttack = this.flags["primary-attack"];
      if (!isPrimaryAttack) {
        damageMult = rollData.action.naturalAttack?.secondary?.damageMult ?? 0.5;
      }
    }

    return damageMult;
  }

  /**
   * Get Current Range Penalty
   *
   * @experimental
   * @returns {number} - Penalty, 0 or higher
   */
  getRangePenalty() {
    const increment = Math.max(1, this.attributes.rangeIncrement ?? 1);
    const penalty = Math.abs(this.attributes.rangeIncrementPenalty ?? 2);
    return Math.max(0, increment - this.noPenaltyIncrements) * penalty;
  }

  /**
   * Number of Increments with No Penalty
   *
   * @experimental
   * @type {number} - Free increments, default 1.
   */
  get noPenaltyIncrements() {
    return 1;
  }

  /**
   * @hidden
   * @override
   */
  async _prepareContext(_options) {
    const action = this.action,
      item = action.item;

    const rollData = this.rollData;

    const hasAttack = action.hasAttack;
    const hasDamage = action.hasDamage;

    const { fields } = foundry.data;

    const context = {
      id: this.id,
      data: rollData,
      item,
      action,
      config: pf1.config,
      rollMode: game.settings.get("core", "rollMode"),
      rollModes: CONFIG.Dice.rollModes,
      hasAttack,
      hasDamage,
      hasDamageAbility: hasDamage && !!action.ability?.damage,
      hasFlags: hasAttack || hasDamage,
      isNaturalAttack: item.system.subType === "natural",
      isWeaponAttack: item.system.subType === "weapon",
      isRanged: action.isRanged,
      isThrown: this.action.actionType === "twak",
      isMelee: !action.isRanged,
      isMeleeWeaponAttackAction: action.actionType === "mwak",
      isRangedWeaponAttackAction: action.isRanged && !action.isCombatManeuver,
      isAttack: item.type === "attack",
      isWeapon: item.type === "weapon",
      isSpell: item.type === "spell",
      isFeat: item.type === "feat",
      isHealing: action.isHealing,
      hasTemplate: action.hasTemplate,
      hasTargets: action.hasTargets,
      attacks: this.attacks,
      flags: this.flags,
      attributes: this.attributes,
      conditionals: this.conditionals,
      usesAmmo: this.action.ammo.type?.length > 0,
      ammo: this.ammoUsage,
      maxIncrement: this.action.range.maxIncrements || 1,
      fields: {
        number: new fields.NumberField(),
        boolean: new fields.BooleanField(),
      },
    };

    if (context.maxIncrement > 1) {
      context.rangePenalty = this.attributes.rangePenalty; // Manual penalty
      context.rangePenaltyPlaceholder = this.getRangePenalty();
    }

    context.isPureRanged = context.isRanged && !context.isThrown;
    const canHold = !context.isPureRanged && (context.isAttack || context.isWeapon) && !context.isNaturalAttack;
    const held = rollData.action?.held || rollData.item?.held || "1h";
    const heldMult = this.attributes.held || held;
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
   * @hidden
   * @override
   */
  async _preparePartContext(partId, context, options) {
    switch (partId) {
      case "main":
        this._prepareMainContext(context, options);
        break;
      case "footer":
        this._prepareFooterContext(context, options);
        break;
    }

    return super._preparePartContext(partId, context, options);
  }

  /**
   * @internal
   * @hidden
   * @param context
   * @param options
   */
  _prepareMainContext(context, options) {
    context.attackChoices = Object.fromEntries(this.attacks.map((atk, idx) => [idx, atk.label]));
  }

  static DEFAULT_FULL_ATTACK = true;

  /**
   * @internal
   * @hidden
   * @param {*} context
   * @param {*} options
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
        }
      );
    } else {
      context.buttons.push({
        type: "submit",
        label: "PF1.Use",
        action: "fullAttack",
        class: "use full",
      });
    }
  }

  /**
   * @hidden
   * @override
   */
  _onRender(context, options) {
    super._onRender(context, options);

    this.#controller?.abort();
    this.#controller = new AbortController();

    /** @type {HTMLElement} */
    const html = this.element.querySelector(".window-content");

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
   * @internal
   * @hidden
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
   * @internal
   * @hidden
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
        if (target.dataset.dtype === "Number") value = parseFloat(value);
        this.attributes[target.name] = value;
        break;
      }
      case "RANGE-PICKER":
        this._onChangeAttribute(event, target);
        break;
      case "INPUT":
        if (target.classList.contains("attribute")) {
          this._onChangeAttribute(event, target);
        } else if (target.classList.contains("flag")) {
          this._onToggleFlag(event, target);
        } else if (target.classList.contains("conditional")) {
          this._onToggleConditional(event, target);
        }
        break;
    }

    this.render({ parts: ["main"] });
  }

  /**
   * Visualize Extra Attacks State
   *
   * Dim extra attacks when hovering single attack button
   *
   * @param {PointerEvent} event
   */
  _visualizeExtraAttacks() {
    const html = this.element.querySelector(".window-content");
    const attacksEl = html.querySelector(".attacks");
    for (const el of attacksEl.querySelectorAll(".attack[data-index]")) {
      const index = parseInt(el.dataset.index);

      el.classList.toggle("disabled", index !== this.attributes.skipAttacks);
    }
  }

  /**
   * Reset Extra Attacks Visualization
   *
   * Undim extra attacks when single attack button hover ends
   */
  _resetExtraAttackVisualization() {
    const html = this.element.querySelector(".window-content");
    const attacksEl = html.querySelector(".attacks");
    for (const el of attacksEl.querySelectorAll(".attack[data-index]")) {
      const index = parseInt(el.dataset.index);

      if (index > this.attributes.skipAttacks) {
        el.classList.remove("disabled");
      }
    }
  }

  /**
   * Toggle Flag
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   * @param {boolean} render - Re-render after
   */
  _onToggleFlag(event, target, render = false) {
    event.preventDefault();

    this.flags[target.name] = target.checked === true;

    // Add or remove haste, rapid-shot or manyshot attack
    switch (target.name) {
      case "haste-attack":
      case "rapid-shot":
      case "manyshot":
        this._toggleExtraAttack(target.name, target.checked);
        break;
      case "primary-attack":
        // Update damage mult to match primary/secondary default
        this.attributes["damage-ability-multiplier"] = this.damageMult;
        break;
    }

    if (render) this.render({ parts: ["main"] });
  }

  LABELS = {
    "haste-attack": game.i18n.localize("PF1.Haste"),
    "rapid-shot": game.i18n.localize("PF1.RapidShot"),
    manyshot: game.i18n.localize("PF1.Manyshot"),
  };

  _toggleExtraAttack(type, enabled = true) {
    if (enabled) {
      const types = new Set(Object.keys(this.LABELS));

      // Correlate manyshot with the first attack, add place the others after
      // Final order should always result in manyshot -> rapishot -> haste with this setup
      let place = 1;
      switch (type) {
        // biome-ignore lint/suspicious/noFallthroughSwitchClause: intentional to simplify code
        case "rapid-shot":
          types.delete("haste-attack"); // Rapid shot can be in front of haste
        case "haste-attack":
          // Push place backwards with haste and rapidshot if other choices are present
          while (types.has(this.attacks[place]?.type)) place++;
          break;
      }

      const attack = new AttackInstance(this.LABELS[type], { abstract: true, type });
      attack.attackBonusTotal = 0;
      this.attacks.splice(place, 0, attack);
      this.setAttackAmmo(place, this.action.item.system.ammo?.default);
    } else {
      this.attacks.findSplice((o) => o.type === type);
    }
  }

  /**
   * Toggle Conditional
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  _onToggleConditional(event, target) {
    event.preventDefault();

    this.conditionals[target.name].enabled = target.checked === true;

    this.render({ parts: ["main"] });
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
      menu.style.top = `${rect.bottom + globalThis.scrollY}px`;
      menu.style.left = `${rect.left + globalThis.scrollX}px`;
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
        await this.item.update({ "system.ammo.-=default": null });
        if (this.item.system.ammo?.default) return; // Failed to set ammo
      }
    } else {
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

    /** @type {ItemPF} */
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

    /** @type {ItemPF} */
    const ammo = this.actor.items.get(ammoId);
    ui.notifications.success("PF1.Application.ActionUse.SetAllAmmo", {
      format: { ammo: ammo?.name || game.i18n.localize("PF1.Application.ActionUse.NoAmmo") },
    });

    this.render({ parts: ["main"] });
  }

  /**
   * Change Attribute
   *
   * @todo Relabel
   *
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  _onChangeAttribute(event, target) {
    event.preventDefault();

    this.attributes[target.name] = target.value;

    // Also change roll data, if appropriate
    switch (target.name) {
      case "cl-offset":
        this.rollData.cl = this.base.cl + parseInt(target.value);
        break;
      case "sl-offset":
        this.rollData.sl = this.base.sl + parseInt(target.value);
        break;
      case "damage-ability-multiplier":
        foundry.utils.setProperty(this.rollData, "action.ability.damageMult", target.value);
        break;
      case "held":
        foundry.utils.setProperty(this.rollData, "action.held", target.value);
        break;
    }

    this.render({ parts: ["main"] });
  }

  initAttacks() {
    const rollData = { ...this.rollData, fullAttack: 1 };

    for (const atk of this.attacks) {
      atk.attackBonusTotal = 0;
      for (const bonus of atk.activeBonuses) {
        const roll = RollPF.safeRollSync(bonus, rollData, undefined, undefined, { minimize: true });
        atk.attackBonusTotal += roll.total;
      }
    }

    // Set ammo usage; this resets the attack ammo association
    if (this.action.ammo.type) {
      const defaultAmmoId = this.action.item.system.ammo?.default;
      for (let a = 0; a < this.attacks.length; a++) {
        const ammoId = a.ammo?.id ?? defaultAmmoId;
        this.setAttackAmmo(a, ammoId);
      }
    }
  }

  // Initializes ammo usage, which helps avoid being able to overuse ammo
  initAmmoUsage() {
    // Init usage record
    for (const ammoData of this.actionUse.getAmmo()) {
      ammoData.used = 0;
      this.ammoUsage[ammoData.id] = ammoData;
    }

    const ammoCost = this.action.ammo.cost ?? 1;

    // Init actual usage
    for (const atk of this.attacks) {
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
    if (!this.action.ammo.type) return;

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
      // TODO: Print warning about not enough ammo
      if (newUsage > this.ammoUsage[ammoId].quantity) ammoId = null;
    }

    /// Set or clear selected ammo
    const availableAmmo = this.actionUse.getAmmo();
    atk.ammo = availableAmmo.find((o) => o.id === ammoId) ?? null;
    if (!atk.ammo) return;

    // Add to ammo usage tracker
    if (!abundant) this.ammoUsage[ammoId].used += ammoCost;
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

    const form = new foundry.applications.ux.FormDataExtended(this.element).object;
    form.fullAttack = fullAttack;

    this.#resolvers.resolve(form);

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
   * @hidden
   * @override
   */
  _onClose(options) {
    super._onClose(options);

    this.#controller?.abort();

    this.#resolvers.resolve(null);
  }

  /**
   * @deprecated
   * @returns {Promise<AttackDialogResult|null>} - Attack configuration object or null if rejected
   */
  show() {
    foundry.utils.logCompatibilityWarning(
      "AttackDialog#show() is deprecated in favor of AttackDialog#promise, AttackDialog.wait(), and standard AppV2 features.",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    this.render(true);

    return this.promise;
  }

  /**
   * Initialize application and wait for its result.
   *
   * This simply initializes the application with provided options, renders it and returns `app.promise`
   *
   * @param {pf1.actionUse.ActionUse} actionUse - Action Use instance
   * @param {object} [options] - Application options
   * @returns {Promise<object|void>} - Resolved configuration, or void if cancelled.
   */
  static wait(actionUse, options = {}) {
    options.actionUse = actionUse;
    const app = new this(options);
    app.render({ force: true, focus: true });
    return app.promise;
  }
}
