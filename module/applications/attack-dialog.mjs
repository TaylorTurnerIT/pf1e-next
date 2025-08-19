import { ActionUseAttack } from "../action-use/action-use.mjs";
import { RollPF } from "@dice/roll.mjs";

export class AttackDialog extends Application {
  /**
   * @param {pf1.actionUse.ActionUse} actionUse
   * @param {object} appOptions
   */
  constructor(actionUse, appOptions = {}) {
    super(appOptions);

    this.actionUse = actionUse;
    this.object = actionUse.action;

    const action = actionUse.action;
    const item = actionUse.item;
    const shared = actionUse.shared;
    this.shared = shared;
    this.attacks = this.shared.attacks;

    if (item.actor) item.actor.apps[this.appId] = this;

    this.useOptions = shared.useOptions ?? {};

    this.rollData = shared.rollData;

    this.initAmmoUsage();
    this.initAttacks();

    this.base = {
      cl: this.rollData.cl ?? 0,
      sl: this.rollData.sl ?? 0,
    };

    const isNaturalAttack = action.item.subType === "natural",
      isPrimaryAttack = isNaturalAttack ? action.naturalAttack.primary !== false : true;

    const useOptions = this.useOptions;

    /** @type {Record<string,boolean>} */
    this.flags = {
      "power-attack": useOptions.powerAttack ?? false,
      "primary-attack": useOptions.primaryAttack ?? isPrimaryAttack,
      "cl-check": useOptions.clCheck ?? item?.system.clCheck === true,
      "measure-template": useOptions.measureTemplate ?? true,
      "haste-attack": useOptions.haste ?? false,
      manyshot: useOptions.manyshot ?? false,
      "rapid-shot": useOptions.rapidShot ?? false,
      "point-blank-shot": useOptions.pointBlankShot ?? false,
      flanking: useOptions.flanking ?? false,
      highGround: useOptions.highGround ?? false,
      charge: useOptions.charge ?? false,
      touch: useOptions.touch ?? action.touch,
    };

    let damageMult = this.damageMult;
    if (useOptions.abilityMult != null) damageMult = useOptions.abilityMult;

    /** @type {Record<string, string>} */
    this.attributes = {
      d20: this.rollData.d20 ?? "",
      "attack-bonus": "",
      "damage-bonus": "",
      "cl-offset": "0",
      "sl-offset": "0",
      rollMode: shared.rollMode || game.settings.get("core", "rollMode"),
      "damage-ability-multiplier": damageMult,
      "measure-template-count": shared.templateCount,
      held: useOptions.held || this.rollData.action?.held || this.rollData.item?.held || "1h",
      skipAttacks: 0,
    };

    this.conditionals = {};
    for (const conditional of action.conditionals) {
      this.conditionals[`conditionals.${conditional.id}`] = {
        enabled: conditional.default === true,
        conditional,
      };
    }

    if (useOptions.haste) this._toggleExtraAttack("haste-attack", true);
    if (useOptions.manyshot) this._toggleExtraAttack("manyshot", true);
    if (useOptions.rapidShot) this._toggleExtraAttack("rapid-shot", true);

    // Callback for AttackDialog.show()
    this.resolve = null;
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

  /** @type {pf1.components.ItemAction} */
  get action() {
    return this.object;
  }

  /**  @type {ItemPF|undefined} */
  get item() {
    return this.action.item;
  }

  /** @type {ActorPF} */
  get actor() {
    return this.item?.actor;
  }

  get title() {
    const action = this.action,
      item = action.item,
      actor = action.actor;

    if (actor) return `${action.name} (${item.name}) – ${actor.name}`;
    return `${action.name} (${item.name})`;
  }

  static get defaultOptions() {
    return {
      ...super.defaultOptions,
      template: "systems/pf1/templates/apps/attack-roll-dialog.hbs",
      classes: ["pf1", "attack-dialog"],
      width: 440,
      height: "auto",
      closeOnSubmit: true,
      sheetConfig: false,
      submitOnChange: false,
      submitOnClose: false,
    };
  }

  getData() {
    const action = this.action,
      item = action.item;

    const rollData = this.rollData;

    // Sync available ammo
    if (this.action.ammo.type) {
      const allAmmo = this.actionUse.getAmmo();
      // Add ammo that did not exist
      for (const ammo of allAmmo) {
        ammo.used = 0;
        this.ammoUsage[ammo.id] ??= ammo;
      }
      // Remove now no longer existing ammo
      const validAmmoChoices = new Set(allAmmo.map((ammo) => ammo.id));
      for (const ammoId of Object.keys(this.ammoUsage)) {
        if (validAmmoChoices.has(ammoId)) continue;

        for (let i = 0; i < this.attacks.length; i++) {
          const atk = this.attacks[i];
          if (atk.ammo?.id === ammoId) this.setAttackAmmo(i);
        }

        delete this.ammoUsage[ammoId];
      }
    }

    const context = {
      data: rollData,
      item,
      action,
      config: pf1.config,
      rollMode: game.settings.get("core", "rollMode"),
      rollModes: CONFIG.Dice.rollModes,
      hasAttack: action.hasAttack,
      hasDamage: action.hasDamage,
      hasDamageAbility: !!action.ability?.damage,
      isNaturalAttack: item.system.subType === "natural",
      isWeaponAttack: item.system.subType === "weapon",
      isRanged: action.isRanged,
      isThrown: this.action.actionType == "twak",
      isMelee: !action.isRanged,
      isMeleeWeaponAttackAction: action.actionType === "mwak",
      isRangedWeaponAttackAction: action.isRanged && !action.isCombatManeuver,
      isAttack: item.type === "attack",
      isWeapon: item.type === "weapon",
      isSpell: item.type === "spell",
      isFeat: item.type === "feat",
      isHealing: action.isHealing,
      hasTemplate: action.hasTemplate,
      attacks: this.attacks,
      flags: this.flags,
      attributes: this.attributes,
      conditionals: this.conditionals,
      usesAmmo: !!this.action.ammo.type,
      ammo: this.ammoUsage,
      attackChoices: Object.fromEntries(this.attacks.map((atk, idx) => [idx, atk.label])),
    };

    context.touchToggle =
      item.system.subType === "firearm" ||
      (context.isRanged && !context.isSpell && !context.isNaturalAttack && !context.isThrown);
    context.isPureRanged = context.isRanged && !context.isThrown;

    // Configure held related data
    const canHold = !context.isPureRanged && (context.isAttack || context.isWeapon) && !context.isNaturalAttack;

    const held = this.attributes.held || rollData.action.held || rollData.item.held || "1h";

    context.held = {
      inheritable: canHold,
      configurable: canHold,
      mult: pf1.config.abilityDamageHeldMultipliers[held] ?? 1,
    };

    return context;
  }

  activateListeners(html) {
    super.activateListeners(html);

    // Form changing
    html.find(`.flags input[type="checkbox"]`).on("change", this._onToggleFlag.bind(this));
    html.find(`input.attribute`).on("change", this._onChangeAttribute.bind(this));
    html.find(`input[type="checkbox"][name="concentration"]`).on("change", this._onToggleFlag.bind(this));
    html.find(`input[type="checkbox"][name="cl-check"]`).on("change", this._onToggleFlag.bind(this));
    html.find(`input[type="checkbox"][name="measure-template"]`).on("change", this._onToggleFlag.bind(this));
    html.find(`select`).on("change", this._onSelectChange.bind(this));
    html.find(`.conditionals input[type="checkbox"]`).on("change", this._onToggleConditional.bind(this));

    // Dropdown menu
    html.find(".ammo-select").on("click", this._onAmmoSelectClick.bind(this));
    html.find(".ammo-select .ammo-item .controls a").on("click", this._onAmmoControlClick.bind(this));
    html.find(".ammo-select .ammo-item").on("click", this._onAmmoClick.bind(this));
    html.on("click", this._unfocusElements.bind(this));

    // Button hover
    html.find(`button[name="attack_single"]`).on("pointerenter", this._hideExtraAttacks.bind(this));
    html.find(`button[name="attack_single"]`).on("pointerleave", this._showExtraAttacks.bind(this));

    // Button press
    html.find(`button[name="attack_single"]`).on("click", (ev) => this.resolveAttack(ev, false));
    html.find(`button[name="attack_full"]`).on("click", (ev) => this.resolveAttack(ev, true));
  }

  _onSelectChange(event) {
    event.preventDefault();

    const elem = event.currentTarget;
    this.attributes[elem.name] = elem.options[elem.selectedIndex].value;
    this.render();
  }

  _hideExtraAttacks(event) {
    const elems = this.element
      .find(".attacks .attack")
      .filter((index, elem) => parseInt(elem.dataset.index) !== parseInt(this.attributes.skipAttacks));
    elems.addClass("disabled");
  }

  _showExtraAttacks(event) {
    this.element
      .find(".attacks .attack")
      .filter((index, elem) => parseInt(elem.dataset.index) >= parseInt(this.attributes.skipAttacks))
      .removeClass("disabled");
  }

  /**
   * @internal
   * @param {object} [options] - Additional options
   * @param {boolean} [options.render=true] - Call render
   * @param {Event} event
   */
  _onToggleFlag(event) {
    if (event?.cancelable) event.preventDefault();

    const elem = event.currentTarget;
    this.flags[elem.name] = elem.checked === true;

    // Add or remove haste, rapid-shot or manyshot attack
    switch (elem.name) {
      case "haste-attack":
      case "rapid-shot":
      case "manyshot": {
        this._toggleExtraAttack(elem.name, elem.checked);
        break;
      }
      case "primary-attack":
        // Update damage mult to match primary/secondary default
        this.attributes["damage-ability-multiplier"] = this.damageMult;
        break;
    }

    this.render();
  }

  _toggleExtraAttack(type, enabled = true) {
    if (enabled) {
      const translationString = {
        "haste-attack": "PF1.Haste",
        "rapid-shot": "PF1.RapidShot",
        manyshot: "PF1.Manyshot",
      };

      const types = new Set(Object.keys(translationString));

      // Correlate manyshot with the first attack, add place the others after
      // Final order should always result in manyshot -> rapishot -> haste with this setup
      let place = 1;
      switch (type) {
        case "rapid-shot":
          types.delete("haste-attack"); // Rapid shot can be in front of haste
        // eslint-disable-next-line no-fallthrough
        case "haste-attack":
          // Push place backwards with haste and rapidshot if other choices are present
          while (types.has(this.attacks[place]?.type)) place++;
          break;
      }

      const attack = new ActionUseAttack(game.i18n.localize(translationString[type]), "", null, {
        abstract: true,
        type,
      });
      attack.attackBonusTotal = 0;
      this.attacks.splice(place, 0, attack);
      this.setAttackAmmo(place, this.action.item.system.ammo?.default);
    } else {
      this.attacks.findSplice((o) => o.type === type);
    }
  }

  _onToggleConditional(event) {
    event.preventDefault();

    const elem = event.currentTarget;
    this.conditionals[elem.name].enabled = elem.checked === true;
    this.render();
  }

  _onAmmoSelectClick(event) {
    event.preventDefault();

    const elem = event.currentTarget;
    const listElem = elem.querySelector("ul");

    // Filter to NOT act when clicking on the list child element
    if (!event.target.closest("ul")) {
      // Set classes for CSS
      listElem.classList.toggle("open");
      const isOpen = listElem.classList.contains("open");
      if (isOpen) elem.classList.add("focus");
      else elem.classList.remove("focus");
    }
  }

  _onAmmoClick(event) {
    const elem = event.target;
    // Don't do anything if this click was actually on its controls
    if (elem.closest(".controls") && !elem.classList.contains("controls")) return;

    event.preventDefault();
    const ammoId = elem.closest(".ammo-item").dataset.id;
    const attackIndex = parseInt(elem.closest(".attack").dataset.index);

    // Set ammo
    this.setAttackAmmo(attackIndex, ammoId === "null" ? null : ammoId);
    this.render();
  }

  async _onAmmoControlClick(event) {
    event.preventDefault();

    const elem = event.currentTarget;
    const ammoId = elem.closest(".ammo-item").dataset.id;
    switch (elem.dataset.type) {
      case "set-default":
        if (ammoId === "null") await this.action.item.update({ "system.ammo.-=default": null });
        else await this.action.item.update({ "system.ammo.default": ammoId });

        // Apply CSS class, since we can't do a render in here and keep the dropdown menu open
        elem
          .closest("ul")
          .querySelectorAll(".ammo-item")
          .forEach((o) => o.classList.remove("default"));
        if (ammoId !== "null") elem.closest(".ammo-item").classList.add("default");
        break;
      case "set-all":
        for (let a = 0; a < this.attacks.length; a++) {
          this.setAttackAmmo(a, ammoId);
        }
        this.render();
    }
  }

  _unfocusElements(event) {
    // Close ammo select
    if (this.element[0].querySelector(".ammo-select") != null && !event.target.closest(".ammo-select")) {
      const elem = this.element[0].querySelector(".ammo-select");
      elem.classList.remove("focus");
      elem.querySelector("ul").classList.remove("open");
    }
  }

  _onChangeAttribute(event) {
    event.preventDefault();

    const elem = event.currentTarget;
    this.attributes[elem.name] = elem.value;

    // Also change roll data, if appropriate
    switch (elem.name) {
      case "cl-offset":
        this.rollData.cl = this.base.cl + parseInt(elem.value);
        break;
      case "sl-offset":
        this.rollData.sl = this.base.sl + parseInt(elem.value);
        break;
      case "damage-ability-multiplier":
        foundry.utils.setProperty(this.rollData, "action.ability.damageMult", elem.value);
        break;
      case "held":
        foundry.utils.setProperty(this.rollData, "action.held", elem.value);
        break;
    }

    this.render();
  }

  initAttacks() {
    for (const atk of this.attacks) {
      atk.attackBonusTotal =
        RollPF.safeRollSync(atk.attackBonus, this.rollData, undefined, undefined, { minimize: true }).total ?? 0;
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
    /** @type {Record<string,AttackAmmoUsage>} */
    this.ammoUsage = this.actionUse.getAmmo().reduce((cur, ammoData) => {
      ammoData.used = 0;
      cur[ammoData.id] = ammoData;

      return cur;
    }, {});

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
    atk.ammo = this.actionUse.getAmmo().find((o) => o.id === ammoId) ?? null;
    if (!atk.ammo) return;

    // Add to ammo usage tracker
    if (!abundant) this.ammoUsage[ammoId].used += ammoCost;
  }

  /**
   * @internal
   * @param {Event} event
   * @param {boolean} fullAttack
   */
  resolveAttack(event, fullAttack = true) {
    event.preventDefault();

    const form = new foundry.applications.ux.FormDataExtended(this.element.find("form")[0]).object;
    form.fullAttack = fullAttack;

    this.resolve(form);
    this.close();
  }

  async close(options = {}) {
    delete this.item?.actor?.apps[this.appId];

    this.resolve(null);
    return super.close(options);
  }

  /**
   * @returns {Promise<object|null>} - Attack configuration object or null if rejected
   */
  show() {
    return new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.render(true);
    });
  }
}

/** @typedef {import("../action-use/action-use.mjs").AttackAmmo} AttackAmmo */

/**
 * @typedef {object} AttackAmmoUsageData
 * @property {number} used - How much of this has been used
 */

// Combine the above, can't have it all in single statement
/**
 * @typedef {AttackAmmo & AttackAmmoUsageData} AttackAmmoUsage
 */
