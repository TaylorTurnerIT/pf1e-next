import * as PF1CONST from "../const.mjs";
import { RollPF } from "@dice/roll.mjs";

const formatTextNotes = (notes) => notes?.map((text) => ({ text })) ?? [];

const extraAttackTypes = new Set(["manyshot", "rapidShot", "haste"]);

export class ActionUse {
  static TEMPLATES = [
    "systems/pf1-next/templates/internal/damage-type-visual.hbs",
    "systems/pf1-next/templates/chat/parts/attack-roll-header.hbs",
    "systems/pf1-next/templates/chat/parts/attack-roll-targets.hbs",
    "systems/pf1-next/templates/chat/parts/attack-roll-footer.hbs",
  ];

  /**
   * The actor this action use is based on.
   *
   * @type {pf1.documents.ActorPF}
   */

  actor;
  /**
   * The actor's token this action use is based on.
   *
   * @type {pf1.documents.TokenDocumentPF}
   */
  token;

  /**
   * The item this action use is based on.
   *
   * @type {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>}
   */
  item;

  /**
   * The action this action use is based on.
   *
   * @type {pf1.models.components.Action}
   */
  action;

  /**
   * The shared data object holding all relevant data for this action use.
   *
   * @type {pf1.components.ActionUseData}
   */
  shared;

  /**
   * @param {pf1.components.ActionUseData} shared - The shared context for this action use
   */
  constructor(shared) {
    Object.defineProperties(this, {
      shared: { value: shared },
      item: { value: shared.item },
      action: { value: shared.action },
      actor: { value: shared.item.actor },
      token: { value: shared.token },
    });

    this.#handleOptionDeprecations();
    this._initialize();
    this._configure();
    this._validate();

    this._addDeprecations();
  }

  /**
   * Handle deprecations
   */
  #handleOptionDeprecations() {
    const { useOptions } = this.shared;
    if (useOptions.rollMode) {
      // @deprecated
      foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of messageMode", {
        since: "PF1 v12",
        until: "PF1 v13",
      });
      useOptions.messageMode = Roll._mapLegacyRollMode(useOptions.rollMode);
    }
  }

  /**
   * Determine whether this action use should open the dialog.
   *
   * @internal
   * @type {boolean}
   */
  get _shouldShowDialog() {
    const { skipDialog } = this.shared.useOptions;
    if (skipDialog !== undefined) return !skipDialog;

    const skipActionDialog = pf1.utils.internal.getSkipDialog("skipActionDialogs", this.shared.event?.shiftKey);
    return !skipActionDialog;
  }

  /**
   * Initial setup
   *
   * @todo Move as much as possibly to {@link pf1.components.ActionUseData}
   *
   * @hidden
   * @internal
   */
  _initialize() {
    // Baseline
    // Initial state before overrides or configuration
    const baseline = {
      enhancement: this.action.enhancementBonus ?? 0,
    };

    // Overrides
    // For deciding if something should get a new automatically determined value
    const { useOptions } = this.shared;
    const overrides = {
      enhancement: useOptions.enhancement,
      rangePenalty: useOptions.rangePenalty,
      rangeIncrement: useOptions.rangeIncrement,
      rangeIncrementPenalty: useOptions.rangeIncrementPenalty,
      pointBlankShot: useOptions.pointBlankShot,
      areaTemplate: useOptions.areaTemplate,
    };

    const chFlags = this.actor?.changeFlags ?? new Set();
    const attacks = useOptions.attacks ?? [];
    const skipAttacks = useOptions.skipAttacks ?? 0;
    // Prepare a full attack for the dialog or when selecting or skipping attacks.
    const fullAttack = this._shouldShowDialog || attacks.length > 0
      || skipAttacks > 0 || (useOptions.fullAttack ?? true);

    // Initialize flags from use options and change flags
    // General configuration
    // Some of these have no explicit effect if dialog is not skipped (e.g. full attack)
    const config = {
      dice: useOptions.dice,
      // Base action
      fullAttack,
      cost: useOptions.cost ?? null,
      primaryAttack: useOptions.primaryAttack ?? this.action.naturalAttack.primary,
      damageAbilityMultiplier: useOptions.abilityMult ?? this.action._source.ability?.damageMult,
      attacks,
      held: useOptions.held ?? this.action._source.held,
      // Attack
      attackBonus: "",
      damageBonus: "",
      // Feats
      powerAttack: useOptions.powerAttack ?? chFlags.has("powerAttack"),
      deadlyAim: useOptions.deadlyAim ?? chFlags.has("deadlyAim"),
      piranhaStrike: useOptions.piranhaStrike ?? chFlags.has("piranhaStrike"),
      haste: useOptions.haste ?? (attacks.includes("haste") || chFlags.has("haste")),
      manyshot: useOptions.manyshot ?? (attacks.includes("manyshot") || chFlags.has("manyshot")),
      rapidShot: useOptions.rapidShot ?? (attacks.includes("rapidShot") || chFlags.has("rapidShot")),
      pointBlankShot: useOptions.pointBlankShot ?? (chFlags.has("pointBlankShot") && this.action.isWeapon),
      // Range
      rangePenalty: overrides.rangePenalty,
      rangeIncrement: Math.max(overrides.rangeIncrement || 1, 1),
      rangeIncrementPenalty: overrides.rangeIncrementPenalty ?? 2,
      touch: useOptions.touch ?? this.action.touch,
      // Situation
      flanking: useOptions.flanking,
      highGround: useOptions.highGround,
      charge: useOptions.charge,
      // Magic
      clCheck: useOptions.clCheck ?? this.item?.system.clCheck === true,
      clOffset: "0",
      slOffset: useOptions.slOffset == null ? "0" : String(useOptions.slOffset),
      pf1NextMetamagic: useOptions.pf1NextMetamagic ?? null,
      // Misc
      areaTemplate: this.action.hasTemplate,
      targetSpacing: useOptions.targetSpacing,
      messageMode: useOptions.messageMode || game.settings.get("core", "messageMode"),
    };

    // Adjust area template usage if skipping
    if (config.areaTemplate && useOptions.skipDialog) {
      config.areaTemplate = game.settings.get(PF1CONST.SYSTEM_ID, "placeMeasureTemplateOnQuickRolls");
    }
    // User override
    if (this.action.hasTemplate && typeof overrides.areaTemplate === "boolean") {
      config.areaTemplate = overrides.areaTemplate;
    }

    // Get either actual token or prototype token for origin disposition
    const sourceDisp = this.token?.disposition ?? this.actor?.prototypeToken.disposition;
    const hostile = CONST.TOKEN_DISPOSITIONS.HOSTILE;
    const friendly = CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    const targetDisp = this.action.targets?.disposition;
    const disposition
      = targetDisp && [hostile, friendly].includes(sourceDisp)
        ? pf1.applications.TokenSelector.getRelativeDisposition(sourceDisp, targetDisp)
        : undefined;

    Object.defineProperties(this.shared, {
      baseline: {
        value: Object.freeze(baseline),
        enumerable: true,
      },
      overrides: {
        value: overrides,
        enumerable: true,
      },
      config: {
        value: config,
        enumerable: true,
      },
      templateData: {
        value: {
          action: this.shared.action,
          item: this.shared.item,
        },
        enumerable: true,
      },
      targetDisposition: {
        value: disposition,
        enumerable: true,
      },
    });
  }

  /**
   * Configure values
   *
   * @hidden
   * @internal
   */
  _configure() {
    const config = this.shared.config;

    const isRanged = this.action.isRanged;

    // Disable inappropriate features

    if (isRanged) {
      config.piranhaStrike = false;
      config.powerAttack = false;
    }
    // is Melee
    else {
      config.deadlyAim = false;
      config.pointBlankShot = false;
    }

    if (!pf1.config.physicalActionTypes.has(this.action.actionType)) {
      config.piranhaStrike = false;
      config.powerAttack = false;
      config.deadlyAim = false;
    }

    for (const type of extraAttackTypes) {
      if (!this.canUseExtraAttack(type)) config[type] = false;
    }

    if (this.item.system.capabilities?.finesse !== true) config.piranhaStrike = false;
    if (config.powerAttack && config.piranhaStrike) config.piranhaStrike = false;

    // @experimental
    Hooks.callAll("pf1.action.configure", this);
  }

  /**
   * Validate configuration
   */
  _validate() {
    const { config } = this.shared;

    if (this.shared.cost !== null && !Number.isSafeInteger(this.shared.cost))
      throw new TypeError(`Invalid value for cost override: ${this.shared.cost}`);

    if (this.shared.config.held && pf1.config.weaponHoldTypes[this.shared.config.held] === undefined) {
      throw new Error(`Unrecognized held option: "${this.shared.config.held}"`);
    }

    const { powerAttack, piranhaStrike, deadlyAim } = config;
    if ([powerAttack, piranhaStrike, deadlyAim].filter(Boolean).length > 1) {
      console.warn("Multiple Power Attack-like features enabled:", { powerAttack, piranhaStrike, deadlyAim });
    }
  }

  /**
   * @internal
   */
  _addDeprecations() {
    const deprecations = {
      "attack-bonus": "attackBonus",
      "damage-bonus": "damageBonus",
      "damage-ability-multiplier": "damageAbilityMultiplier",
      "power-attack": "powerAttack",
      "primary-attack": "primaryAttack",
      "measure-template": "areaTemplate",
      "haste-attack": "haste",
      "rapid-shot": "rapidShot",
      "point-blank-shot": "pointBlankShot",
      "cl-check": "clCheck",
      "cl-offset": "clOffset",
      "sl-offset": "slOffset",
    };

    for (const [prior, replacement] of Object.entries(deprecations)) {
      Object.defineProperty(this.shared.config, prior, {
        get() {
          foundry.utils.logCompatibilityWarning(`"${prior}" action flag is deprecated in favor of "${replacement}"`, {
            since: "PF1 v12",
            until: "PF1 v13",
          });
          return this[replacement];
        },
        set(v) {
          foundry.utils.logCompatibilityWarning(`"${prior}" action flag is deprecated in favor of "${replacement}"`, {
            since: "PF1 v12",
            until: "PF1 v13",
          });
          this[replacement] = v;
        },
      });
    }
  }

  /**
   * Roll Data
   *
   * @type {object}
   */
  get rollData() {
    return this.shared.rollData;
  }

  /**
   * @returns {Promise<number>} - 0 when successful, otherwise one of the {@link pf1.const.ACTION_ERRORS} constants.
   */
  checkRequirements() {
    const actor = this.actor;

    if (actor && !actor.isOwner) {
      ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
      return pf1.const.ACTION_ERRORS.NO_ACTOR_PERM;
    }

    if (this.action.isCombatManeuver && actor.system.config?.noManeuvers) {
      ui.notifications.warn("PF1.Error.DisallowedActionType", { format: { name: actor.name } });
      return pf1.const.ACTION_ERRORS.DISALLOWED_ACTION_TYPE;
    }

    if (this.item.type === "feat" && this.item.system.disabled) {
      ui.notifications.warn("PF1.Error.FeatDisabled", { localize: true });
      return pf1.const.ACTION_ERRORS.DISABLED;
    }

    if (this.item.type === "spell" && !this.action.alwaysUsable) {
      /** @type {pf1.models.item.SpellModel} */
      const spell = this.item.system;
      if (spell.preparation.max === 0) {
        ui.notifications.warn("PF1.Error.InsufficientPreparation", { format: { name: this.item.name } });
        return pf1.const.ACTION_ERRORS.NOT_PREPARED;
      }
    }

    // Cost override set to 0 or to increase charges/quantity
    if (this.shared.cost !== null && this.shared.cost <= 0) return 0;

    if (this.action.alwaysUsable) return 0;

    if (this.item.isPhysical) {
      const itemQuantity = this.item.system.quantity || 0;
      if (itemQuantity <= 0) {
        ui.notifications.warn("PF1.Error.NoQuantity", { localize: true });
        return pf1.const.ACTION_ERRORS.INSUFFICIENT_QUANTITY;
      }
    }

    if (this.action.isSelfCharged && this.action.uses.self?.value < 1) {
      ui.notifications.warn("PF1.Error.InsufficientCharges", {
        format: { name: `${this.item.name}: ${this.action.name}` },
      });
      return pf1.const.ACTION_ERRORS.INSUFFICIENT_CHARGES;
    }

    return 0;
  }

  getRollData() {
    const rollData = this.action.getRollData({ cache: false });

    // Init values
    rollData.dcBonus ||= 0;
    rollData.chargeCost ||= 0;
    rollData.chargeCostBonus ||= 0;

    rollData.critMultBonus ||= 0;

    this.shared._baseSl = rollData.sl;
    this.shared.rollData = rollData;
  }

  /**
   * Creates and renders an attack roll dialog, and returns a result.
   *
   * @returns {Promise<boolean>} - False if cancelled, true otherwise
   */
  async promptUse() {
    return pf1.applications.ActionDialog.wait(this);
  }

  /**
   * Set the range values based on the first target.
   *
   * @internal
   */
  prepareRange() {
    const targets = game.user.targets;
    const token = this.shared.token?.object;

    if (!targets.size || !token) return;

    const tokenPos = token.getOccupiedCells();

    const targetDistances = targets.map((target) => {
      const targetPos = target.getOccupiedCells();

      // Find the shortest path between the token and the target
      let targetDistance = 0;
      for (const sPos of tokenPos) {
        for (const tPos of targetPos) {
          const distance = canvas.grid.measurePath([sPos, tPos]).distance;

          if (distance < targetDistance || targetDistance === 0) targetDistance = distance;
          if (targetDistance <= 0) return targetDistance;
        }
      }

      return targetDistance;
    });

    const tokenTargetDistance = Math.min(...targetDistances);

    // Disable PBS if target is too far away
    if (tokenTargetDistance > 30 && this.shared.overrides.pointBlankShot === undefined) {
      this.shared.config.pointBlankShot = false;
    }

    const maxIncrement = this.action.range.maxIncrements;
    if (this.shared.overrides.rangeIncrement === undefined && maxIncrement > 1) {
      const increment = this.action.getRange({ type: "single", rollData: this.shared.rollData });
      if (increment > 0) {
        const rangeIncrement = Math.min(Math.ceil(tokenTargetDistance / increment), maxIncrement);
        this.shared.config.rangeIncrement = rangeIncrement;
      }
    }
  }

  /**
   * Apply {@link pf1.components.ActionUseData.config configuration}
   */
  applyConfig() {
    const { rollData, config } = this.shared;

    if (config.templateCount < 1) config.templateCount = 1;

    // TODO: No Penalty Increments
    config.rangePenalty ??= (config.rangeIncrement - 1) * config.rangeIncrementPenalty;

    config.fullAttack ??= true;

    if (config.attackBonus) {
      this.shared.attackBonus.push(config.attackBonus);
    }
    if (config.damageBonus) {
      this.shared.damageBonus.push(config.damageBonus);
    }

    // Range Penalty, if any
    if (config.rangePenalty && this.action.isRanged) {
      this.shared.attackBonus.push(`${-config.rangePenalty}[${_loc("PF1.Range.Penalty")}]`);
    }

    // TODO: Make these numbers configurable
    // Point-Blank Shot
    if (config.pointBlankShot) {
      const label = _loc("PF1.ChangeFlags.pointBlankShot");
      this.shared.attackBonus.push(`1[${label}]`);
      this.shared.damageBonus.push(`1[${label}]`);
    }

    if (config.flanking)
      this.shared.attackBonus.push(`2[${_loc("PF1.Flanking")}]`);

    if (config.highGround)
      this.shared.attackBonus.push(`1[${_loc("PF1.HighGround")}]`);

    if (config.charge)
      this.shared.attackBonus.push(`2[${_loc("PF1.Charge.one")}]`);

    rollData.fullAttack = this.shared.fullAttack ? 1 : 0;

    // Rapid Shot
    if (config.rapidShot && this.shared.fullAttack) {
      this.shared.attackBonus.push(`-2[${_loc("PF1.ChangeFlags.rapidShot")}]`);
    }

    // Primary attack
    foundry.utils.setProperty(rollData, "action.naturalAttack.primary", config.primaryAttack);

    // Set held type
    const held = config.held || this.action.held || this.item.held || "1h";
    rollData.action.held = held;

    // Set touch
    config.touch ??= this.action.touch ?? false;

    // Damage multiplier
    const abilityDamageMultOverride = config.damageAbilityMultiplier;
    if (abilityDamageMultOverride != null) {
      rollData.action.ability.damageMult = abilityDamageMultOverride;
    }

    // Power Attack-likes
    const powerAttack = this.shared.powerAttack;
    if (powerAttack) {
      const pa = this.getPowerAttack();

      let paLabel;
      if (config.powerAttack) {
        paLabel = _loc("PF1.ChangeFlags.powerAttack");
      }
      else if (config.piranhaStrike) {
        paLabel = _loc("PF1.ChangeFlags.piranhaStrike");
      }
      else if (config.deadlyAim) {
        paLabel = _loc("PF1.ChangeFlags.deadlyAim");
      }

      // Add bonuses
      this.shared.attackBonus.push(`${pa.attack}[${paLabel}]`);
    }
    else {
      rollData.powerAttackBonus = 0;
      rollData.powerAttackPenalty = 0;
    }

    // Conditionals
    const { conditionals } = config;

    this.shared.conditionals = [];
    if (conditionals) {
      for (const [condId, enabled] of Object.entries(conditionals)) {
        if (enabled) this.shared.conditionals.push(condId);
      }
    }
    // Conditional defaults for fast-forwarding
    else {
      for (const con of this.action.conditionals) {
        if (con.default) {
          this.shared.conditionals.push(con.id);
        }
      }
    }

    // Apply secondary attack penalties
    if (rollData.item.subType === "natural" && rollData.action.naturalAttack.primary === false) {
      const attackBonus
        = rollData.action.naturalAttack?.secondary?.attackBonus || pf1.config.naturalAttacks.secondary.penalty;
      let damageMult = rollData.action.naturalAttack?.secondary?.damageMult ?? 0.5;
      // Allow dialog override to work
      if (abilityDamageMultOverride) damageMult = abilityDamageMultOverride;
      this.shared.attackBonus.push(`(${attackBonus})[${_loc("PF1.NaturalAttack.Secondary")}]`);
      rollData.action.ability.damageMult = damageMult;
    }

    // Apply PF1e-Next metamagic Save DC spell-level offset (e.g., Heighten Spell) without double-applying
    if (config.pf1NextMetamagic) {
      rollData.pf1NextMetamagic = config.pf1NextMetamagic;
      const slOff = Number(config.slOffset ?? config.pf1NextMetamagic.slOffset ?? 0);
      if (Number.isFinite(slOff) && slOff !== 0 && Number.isFinite(this.shared._baseSl)) {
        rollData.sl = this.shared._baseSl + slOff;
      }
    }

    this._applyAttackSelection();
  }

  /**
   * Get Power Attack attack and damage modifiers
   *
   * This also modifies the attached roll data.
   *
   * @experimental
   * @returns {{attack:number,damage:number}}
   */
  getPowerAttack() {
    const { config, rollData } = this.shared;

    let type;
    if (config.powerAttack)
      type = "powerAttack";
    else if (config.piranhaStrike)
      type = "piranhaStrike";
    else if (config.deadlyAim)
      type = "deadlyAim";
    else {
      delete rollData.powerAttackBonus;
      delete rollData.powerAttackPenalty;
      return { attack: 0, damage: 0 };
    }

    const basePowerAttackBonus = rollData.action.powerAttack?.damageBonus ?? 2;
    let damageBonus = (1 + Math.floor(rollData.bab / 4)) * basePowerAttackBonus;

    // Get multiplier
    const { primaryAttack: primary, damageAbilityMultiplier: damageMult, held } = config;
    const paMult = this.action.getPowerAttackMult({ type, primary, damageMult, held });

    // Apply multiplier
    damageBonus = Math.floor(damageBonus * paMult);

    // Get penalty
    const attackPenalty = -(1 + Math.floor(rollData.bab / 4));

    rollData.powerAttackBonus = damageBonus;
    rollData.powerAttackPenalty = attackPenalty;

    return {
      attack: attackPenalty,
      damage: damageBonus,
    };
  }

  /**
   * Get Current Range Penalty
   *
   * @experimental
   * @returns {number} - Penalty, 0 or higher
   */
  getRangePenalty() {
    const increment = Math.max(1, this.shared.config.rangeIncrement ?? 1);
    const penalty = Math.max(this.shared.config.rangeIncrementPenalty ?? 2, 0);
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
   * Generates available attacks and resolves the initial selection.
   *
   * @returns {pf1.components.AttackInstance[]} The generated attacks.
   */
  generateAttacks() {
    const { rollData, shared } = this;
    const full = shared.config.fullAttack;
    shared.attacks = this.action.getAttacks({ full, rollData, conditionals: false, bonuses: false, resolve: false });
    if (full) this._updateExtraAttacksFromConfig();

    // Reserve default ammo in firing order after all extra attacks have been added.
    this._indexAttacks();
    this._assignDefaultAmmo(shared.attacks);

    if (!full) return shared.attacks;

    const skipAttacks = shared.useOptions.skipAttacks ?? 0;
    if (shared.config.attacks?.length) {
      const selected = new Set(shared.config.attacks);
      // Selecting either arrow of the first attack selects both when Manyshot is available.
      if ((selected.has(0) || selected.has("manyshot")) && this.haveAttackType("manyshot")) {
        selected.add(0);
        selected.add("manyshot");
      }
      shared.config.attacks = shared.attacks.filter((attack) => selected.has(attack.selectionId)).map((attack) => attack.selectionId);
    }
    else if (skipAttacks > 0) {
      // skipAttacks uses the logical index, which the first attack and Manyshot share.
      shared.config.attacks = shared.attacks.filter((attack) => attack.index >= skipAttacks).map((attack) => attack.selectionId);
    }
    return shared.attacks;
  }

  /**
   * Determine whether the action supports a given optional attack.
   *
   * @internal
   * @param {"manyshot" | "rapidShot" | "haste"} type
   * @returns {boolean}
   */
  canUseExtraAttack(type) {
    if (!this.shared.config.fullAttack) return false;
    const { action } = this;
    if (!pf1.config.physicalActionTypes.has(action.actionType)) return false;
    switch (type) {
      case "haste":
        return pf1.config.extraAttacks[action.extraAttacks.type]?.iteratives === true;
      case "rapidShot":
        return action.isRanged;
      case "manyshot":
        return action.isRanged && action.hasDamage;
      default:
        return false;
    }
  }

  /**
   * Update an optional attack and its selection without changing existing ammo choices.
   *
   * @internal
   * @param {"manyshot" | "rapidShot" | "haste"} type
   * @param {boolean} [enabled] - Defaults to the resolved configuration
   */
  setExtraAttack(type, enabled = this.shared.config[type]) {
    const { config } = this.shared;
    config[type] = enabled && this.canUseExtraAttack(type);
    const added = this._updateExtraAttacksFromConfig();

    // Remove disabled extras from the selection and keep Manyshot paired with attack 0.
    const selected = config.attacks ?? [];
    if (!this.haveAttackType(type)) config.attacks = selected.filter((id) => id !== type);
    else if (type === "manyshot" && selected.includes(0) && !selected.includes(type)) {
      config.attacks = [...selected, type];
    }

    this._indexAttacks();
    this._assignDefaultAmmo(added);
  }

  /**
   * @returns {pf1.components.AttackInstance[]} The newly created attacks
   */
  _updateExtraAttacksFromConfig() {
    const { attacks, config } = this.shared;
    const added = [];
    // The optional attacks form an ordered block immediately after the first attack.
    let position = 1;
    for (const type of extraAttackTypes) {
      if (attacks[position]?.type === type) {
        if (config[type]) position++;
        else attacks.splice(position, 1);
      }
      else if (config[type]) {
        const attack = new pf1.components.AttackInstance(_loc(`PF1.ChangeFlags.${type}`), { abstract: true, type });
        attacks.splice(position, 0, attack);
        added.push(attack);
        position++;
      }
    }

    return added;
  }

  _indexAttacks() {
    let index = 0;
    let selectionIndex = 0;
    for (const atk of this.shared.attacks) {
      atk.index = atk.type === "manyshot" ? index - 1 : index++;
      atk.selectionId = extraAttackTypes.has(atk.type) ? atk.type : selectionIndex++;
    }
  }

  /**
   * Limit the generated attacks to the requested selection or a single attack.
   */
  _applyAttackSelection() {
    const { shared } = this;
    const attackCountBeforeSelection = shared.attacks.length;
    const selected = shared.config.attacks;

    if (!shared.fullAttack) shared.attacks = shared.attacks.slice(0, 1);
    else if (selected?.length) {
      shared.attacks = shared.attacks.filter((attack) => selected.includes(attack.selectionId));
    }
    // An empty config.attacks normally means roll everything, including when the dialog's All button clears it.
    // If the dialog was skipped and the caller requested a selection, the empty list means nothing matched.
    // Clear shared.attacks in that case so process() warns instead of rolling everything.
    else if (!this._shouldShowDialog) {
      const { attacks, skipAttacks } = shared.useOptions;
      if (attacks?.length || (skipAttacks ?? 0) > 0) {
        shared.attacks = [];
        return;
      }
    }

    if (shared.attacks.length === attackCountBeforeSelection) return;

    // Removed attacks may have reserved ammo during generation.
    if (this.action.ammo.cost > 0) {
      // respect ammo choices made during the dialog
      if (this._shouldShowDialog) return;

      const attacksWithoutAmmo = shared.attacks.filter((attack) => !attack.hasAmmo);
      this._assignDefaultAmmo(attacksWithoutAmmo);
    }
  }

  /**
   * @param {pf1.components.AttackInstance[]} attacks
   */
  _assignDefaultAmmo(attacks) {
    if (!this.usesAmmo || !attacks.length) return;
    const ammo = this.getAmmo().find((entry) => entry.isDefault);
    if (!ammo) return;

    const cost = this.action.ammo.cost;
    let remaining = ammo.abundant ? Infinity : ammo.quantity - (this.getAmmoUsage()[ammo.id] ?? 0);
    for (const attack of attacks) {
      if (remaining < cost) break;
      attack.ammo = ammo;
      remaining -= cost;
    }
  }

  /**
   * Count the ammunition assigned to attacks.
   *
   * @internal
   * @param {pf1.components.AttackInstance} [exclude] - Ignore this attack when replacing its ammunition
   * @param {number} [cost] - Ammunition used per attack
   * @returns {Record<string, number>}
   */
  getAmmoUsage(exclude, cost = this.action.ammo.cost) {
    const usage = {};
    for (const attack of this.shared.attacks) {
      if (attack === exclude || !attack.ammo) continue;
      const item = this.actor?.items.get(attack.ammo.id);
      if (!item || item.system.abundant) continue;
      usage[item.id] = (usage[item.id] ?? 0) + cost;
    }
    return usage;
  }

  /**
   * Set an attack's ammunition if the selected supply can cover it.
   *
   * @internal
   * @param {pf1.components.AttackInstance} attack
   * @param {string | null} ammoId
   */
  setAttackAmmo(attack, ammoId) {
    const ammo = this.getAmmo().find((entry) => entry.id === ammoId);
    const cost = this.action.ammo.cost;
    let used = 0;
    if (ammo && !ammo.abundant) {
      used = this.getAmmoUsage(attack)[ammo.id] ?? 0;
    }
    attack.ammo = ammo && (ammo.abundant || used + cost <= ammo.quantity) ? ammo : null;
  }

  /**
   * @returns {pf1.components.AttackInstance[]} The attacks that can fire
   */
  _filterAttacksByAmmo() {
    const withAmmo = [];
    for (const attack of this.shared.attacks) {
      if (attack.type === "manyshot") {
        // only include manyshot if the first attack is still included
        if (attack.hasAmmo && withAmmo.at(-1)?.index === attack.index) withAmmo.push(attack);
      }
      else if (attack.hasAmmo || this.action.alwaysUsable) withAmmo.push(attack);
    }
    return withAmmo;
  }

  async autoSelectAmmo() {
    if (!this.usesAmmo) return;

    const { type: ammoType, cost: ammoCost } = this.action.ammo;

    const item = this.item.defaultAmmo;
    if (item && item.system.quantity >= ammoCost) return;

    const ammo = this.actor.itemTypes.ammo
      .filter((i) => i.system.subType === ammoType && i.system.quantity >= ammoCost && i.system.identified !== false)
      .sort((a, b) => a.system.price - b.system.price);

    if (ammo.length === 0) return;

    await this.item.update({ "system.ammo.default": ammo[0].id });
  }

  /**
   * Uses ammo
   *
   * @type {boolean}
   */
  get usesAmmo() {
    return this.action.hasAttack && this.action.ammo.type;
  }

  /**
   * Fetch valid ammo items from actor.
   *
   * @returns {AttackAmmo[]} - Available ammo options
   */
  getAmmo() {
    if (!this.usesAmmo) return [];

    const actor = this.actor;
    const ammoCost = this.action.ammo.cost;
    const availableAmmo = actor?.itemTypes.ammo.filter((item) => this._filterAmmo(item, ammoCost)) ?? [];

    const defaultAmmo = this.item.defaultAmmo;

    return availableAmmo.map((ammo) => ({
      id: ammo.id,
      quantity: ammo.system.quantity || 0,
      abundant: ammo.system.abundant || false,
      data: ammo.toObject(),
      document: ammo,
      isDefault: defaultAmmo === ammo,
    }));
  }

  /**
   * Determine if item is valid for use as ammo.
   *
   * @private
   * @param {pf1.documents.ItemPF<pf1.models.item.AmmoModel>} item - Item to filter
   * @param {number} ammoCost - Ammo usage per attack
   * @returns {boolean} - Whether the provide ammo is valid.
   */
  _filterAmmo(item, ammoCost = 1) {
    if (item.type !== "ammo") return false;
    if (item.system.quantity === 0) return false;

    if (item.system.abundant) ammoCost = 0;
    if (item.system.quantity < ammoCost) return false;

    const ammoType = item.subType;
    if (!ammoType) return true;

    if (this.action.ammo.type !== ammoType) return false;

    // Container restrictions
    if (item.inContainer) {
      /** @type {pf1.documents.ItemPF<pf1.models.item.ContainerModel>} */
      const container = item.container;
      if (container) {
        // Deny access if container is not marked as quickly accessible
        if (container.system.quickAccess !== true) return false;
        // Deny access if the container is in another container
        if (container.inContainer) return false;
      }
    }

    return true;
  }

  /**
   * Subtracts ammo for this attack, updating relevant items with new quantities.
   *
   * @param {number} [value=1] - How much ammo to subtract.
   * @returns {Promise} - Promise that resolves once ammo update is complete.
   */
  async subtractAmmo(value = 1) {
    if (!this.usesAmmo) return;

    const ammoUsage = this.getAmmoUsage(undefined, value);
    this.shared.ammoUsage = ammoUsage;

    const itemUpdates = Object.entries(ammoUsage).map(([ammoId, usage]) => ({
      _id: ammoId,
      "system.quantity": this.actor.items.get(ammoId).system.quantity - usage,
    }));
    if (itemUpdates.length) return this.actor.updateEmbeddedDocuments("Item", itemUpdates);
  }

  /**
   * Update remaining ammo in {@link pf1.components.ChatAttack}s
   */
  updateAmmoUsage() {
    const actor = this.actor;
    const ammoCost = this.action.ammo.cost;
    if (ammoCost <= 0) return;
    if (!this.action.hasAttack) return;

    for (const atk of this.shared.attacks) {
      const ammoId = atk.ammo?.id;
      if (!ammoId) continue;
      const chatAtk = atk.chatAttack;
      if (!chatAtk) continue;

      /** @type {number} */
      const ammo = actor.items.get(ammoId)?.system.quantity;
      chatAtk.ammo.remaining = ammo;
      chatAtk.ammo.quantity = ammoCost;
    }
  }

  async handleConditionals() {
    if (!this.shared.conditionals?.length) return;

    const rollData = this.rollData;

    const rollDataConds = {};

    for (const condId of this.shared.conditionals) {
      const conditional = this.action.conditionals.get(condId);

      const tag = pf1.utils.createTag(conditional.name);
      for (const [modKey, modifier] of conditional.modifiers.entries()) {
        // Ignore poorly configured modifiers
        if (!modifier.target || !modifier.formula?.length || modifier.formula === "0") {
          console.debug("PF1 | Ignored unconfigured conditional modifier:", modifier.uuid);
          continue;
        }

        // Adds a formula's result to rollData to allow referencing it.
        // Due to being its own roll, this will only correctly work for static formulae.
        const conditionalRoll = await RollPF.safeRoll(modifier.formula, rollData, undefined, undefined, {
          allowInteractive: false,
        });
        if (conditionalRoll.err) {
          ui.notifications.warn(
            _loc("PF1.Warning.ConditionalRoll", { number: modKey + 1, name: conditional.name }),
          );
          // Skip modifier to avoid multiple errors from one non-evaluating entry
          continue;
        }

        rollDataConds[tag] ??= {};
        rollDataConds[tag][modKey] = conditionalRoll.total;

        // Create a key string for the formula array
        const partString = modifier.partID;

        // Add formula in simple format
        switch (modifier.target) {
          case "attack":
          case "effect":
          case "charges":
          case "misc":
          case "dc":
          case "cl": {
            const hasFlavor = /\[.*\]/.test(modifier.formula);
            const flavoredFormula = hasFlavor
              ? modifier.formula
              : `(${modifier.formula})[${pf1.utils.formula.safeFlair(conditional.name)}]`;
            this.shared.conditionalPartsCommon[partString] = [
              ...(this.shared.conditionalPartsCommon[partString] ?? []),
              flavoredFormula,
            ];
            break;
          }
          // Add formula as array for damage
          case "damage":
            this.shared.conditionalPartsCommon[partString] = [
              ...(this.shared.conditionalPartsCommon[partString] ?? []),
              [modifier.formula, modifier.damageType, false],
            ];
            break;
          // Add formula to enhancement property
          case "enhancement":
            /**
             * Used for later enhancement override at rollAttack
             *
             * @see {@link pf1.models.components.Action.rollAttack}
             */
            this.shared.conditionalPartsCommon.enhancement = [
              ...(this.shared.conditionalPartsCommon.enhancement ?? []),
              conditionalRoll.total,
            ];
            break;
          // Add formula to the size property
          case "size":
            rollData.size += conditionalRoll.total;
            if (rollData.item) {
              rollData.item.size += conditionalRoll.total;
            }
            break;
          case "critMult":
            rollData.critMultBonus += conditionalRoll.total;
            break;
          default:
            console.warn("Invalid conditional target:", modifier.target);
            break;
        }
      }
    }

    // Expand data into rollData to enable referencing in formulae
    rollData.conditionals = rollDataConds;

    // Add specific pre-rolled rollData entries
    for (const target of ["cl", "dc", "charges"]) {
      const cond = this.shared.conditionalPartsCommon[target];
      if (!cond) continue;
      const formula = cond.join(" + ");
      const roll = await RollPF.safeRoll(formula, rollData, [target, formula]);
      switch (target) {
        case "cl":
          rollData.cl += roll.total;
          break;
        case "dc":
          rollData.dcBonus += roll.total;
          break;
        case "charges":
          rollData.chargeCostBonus += roll.total;
          break;
      }
    }
  }

  /**
   * Checks all requirements to make the attack. This is after the attack dialog's data has been parsed.
   *
   * @returns {Promise<number> | number} 0 if successful, otherwise one of the {@link pf1.const.ACTION_ERRORS} constants.
   */
  checkAttackRequirements() {
    let cost = this.rollData.chargeCost;

    const isSpell = this.item.type === "spell";

    if (cost > 0 && !this.action.alwaysUsable) {
      let uses = this.item.charges;
      if (isSpell) {
        const profile = this.item.system.getProfile()?.system;
        if (profile?.spontaneous) {
          if (this.item.system.preparation.value) {
            const slotLevel = this.shared.config.pf1NextMetamagic?.effectiveSlotLevel;
            if (Number.isInteger(slotLevel) && !profile.spellPoints?.enabled) {
              // Fail closed if the effective metamagic slot level is unavailable or empty on this spellbook
              uses = profile.levels?.[slotLevel] ? Number(profile.levels[slotLevel].value ?? 0) : 0;
            }
          }
          else {
            cost = Infinity;
          }
        }
      }

      // Cancel usage on insufficient charges
      if (cost > uses) {
        // Only spells have variable max uses
        if (isSpell && this.item.maxCharges <= 0) {
          ui.notifications.warn("PF1.Error.InsufficientPreparation", { format: { name: this.item.name } });
        }
        else {
          ui.notifications.warn("PF1.Error.InsufficientCharges", { format: { name: this.item.name } });
        }
        return pf1.const.ACTION_ERRORS.INSUFFICIENT_CHARGES;
      }
    }

    return 0;
  }

  /**
   * Generates ChatAttack entries based off the attack type.
   */
  async generateChatAttacks() {
    // Normal attack(s)
    if (this.action.hasAttack) await this.addAttacks();
    // Damage only
    else if (this.action.hasDamage) await this.addDamage();
    // for effect notes only
    else await this.addEmptyAttack();

    const misfire = this.action.misfire ?? 0;

    // Fill in ammo use details
    for (const attack of this.shared.attacks) {
      if (!attack.hasAmmo) continue;
      const atk = attack.chatAttack;
      if (!atk) continue;

      // Set ammo
      atk.setAmmo(attack.ammo.id);

      // Mark misfire
      if (atk.ammo) {
        const d20 = atk.attack?.d20?.total;
        atk.ammo.misfire = d20 <= misfire;
      }
    }

    // Add save info
    this.shared.save = this.action.save.type;
    this.shared.saveDC = this.action.getDC(this.rollData);
  }

  #CONDITIONAL_TEMPLATES = [
    ["attack.normal", "attack.<id>.normal"],
    ["attack.crit", "attack.<id>.crit"],
    ["damage.normal", "damage.<id>.normal"],
    ["damage.crit", "damage.<id>.crit"],
    ["damage.nonCrit", "damage.<id>.nonCrit"],
  ];

  /**
   * Get the conditional targets for an attack.
   *
   * @internal
   * @param {pf1.components.AttackInstance} attack
   * @returns {string[]}
   */
  getAttackConditionalTargets(attack) {
    // attack_# here will match attacks sequentially, including manyshot and others
    const targets = [`attack_${attack.index}`, "allAttack", "allDamage"];
    if (attack.manualIndex !== null) targets.push(`manualAttack_${attack.manualIndex}`);

    if (attack.type === "rapidShot") {
      targets.push("rapidShotAttack", "rapidShotDamage");
    }
    else if (attack.type === "haste") {
      targets.push("hasteAttack", "hasteDamage");
    }
    return targets;
  }

  /**
   * Determines conditional parts used in a specific attack.
   *
   * @param {pf1.components.AttackInstance} atk - The attack used.
   * @returns {ConditionalParts} The conditional parts used.
   */
  _getConditionalParts(atk) {
    const result = {};
    const targets = this.getAttackConditionalTargets(atk);

    for (const [templateKey, templateStr] of this.#CONDITIONAL_TEMPLATES) {
      result[templateKey] ??= [];

      for (const target of targets) {
        const parsedStr = templateStr.replace("<id>", target);
        const conds = this.shared.conditionalPartsCommon[parsedStr];
        if (conds?.length) result[templateKey].push(...conds);
      }
    }

    return result;
  }

  /**
   * Adds ChatAttack entries to an attack's shared context.
   */
  async addAttacks() {
    const rollData = this.rollData;

    for (const atk of this.shared.attacks) {
      // Combine conditional modifiers for attack and damage
      // BUG: Numbered conditional targets can match a different attack when extra attacks are enabled.
      const conditionalParts = this._getConditionalParts(atk);

      // BUG: Numbered conditional targets can match a different attack when extra attacks are enabled.
      rollData.attackCount = atk.index;

      // Create attack object
      const attack = new pf1.components.ChatAttack(this.action, {
        label: atk.label,
        rollData,
        targets: game.user.targets,
        actionUse: this,
      });

      if (atk.type !== "manyshot") {
        // Add attack roll
        await attack.addAttack({
          extraParts: [...this.shared.attackBonus, ...atk.activeBonuses],
          conditionalParts,
        });
      }

      // Add damage
      if (this.action.hasDamage) {
        const extraParts = foundry.utils.deepClone(this.shared.damageBonus);
        const nonCritParts = [];
        const critParts = [];

        // Add power attack bonus
        if (rollData.powerAttackBonus > 0) {
          // Get label
          let paLabel;
          if (this.shared.config.powerAttack) paLabel = _loc("PF1.ChangeFlags.powerAttack");
          else if (this.shared.config.piranhaStrike) paLabel = _loc("PF1.ChangeFlags.piranhaStrike");
          else if (this.shared.config.deadlyAim) paLabel = _loc("PF1.ChangeFlags.deadlyAim");

          const powerAttackBonus = rollData.powerAttackBonus;
          const powerAttackCritBonus = powerAttackBonus * (rollData.action?.powerAttack?.critMultiplier ?? 1);
          nonCritParts.push(`${powerAttackBonus}[${paLabel}]`);
          critParts.push(`${powerAttackCritBonus}[${paLabel}]`);
        }

        // Add damage
        let flavor = null;
        if (atk.type === "manyshot") flavor = _loc("PF1.ChangeFlags.manyshot");
        await attack.addDamage({
          flavor,
          extraParts: [...extraParts, ...nonCritParts],
          critical: false,
          conditionalParts,
        });

        // Add critical hit damage
        if (attack.hasCritConfirm) {
          await attack.addDamage({ extraParts: [...extraParts, ...critParts], critical: true, conditionalParts });
        }
      }

      // Add to list
      this.shared.chatAttacks.push(attack);

      // Add a reference to the attack that created this chat attack
      atk.chatAttack = attack;
    }

    // Cleanup rollData
    delete rollData.attackCount;
  }

  /**
   * Adds a ChatAttack entry for damage to an attack's shared context.
   */
  async addDamage() {
    // Set conditional modifiers
    this.shared.conditionalParts = {
      "damage.normal": this.shared.conditionalPartsCommon["damage.allDamage.normal"] ?? [],
    };

    const attack = new pf1.components.ChatAttack(this.action, {
      rollData: this.rollData,
      primaryAttack: this.shared.primaryAttack,
      actionUse: this,
    });
    // Add damage
    await attack.addDamage({
      extraParts: foundry.utils.deepClone(this.shared.damageBonus),
      critical: false,
      conditionalParts: this.shared.conditionalParts,
    });

    // Add to list
    this.shared.chatAttacks.push(attack);
  }

  async addFootnotes() {
    if (!this.item) return;

    const actor = this.actor;
    const rollData = this.shared.rollData;

    const type = this.action.actionType;
    const typeMap = {
      rsak: ["ranged", "rangedSpell"],
      rwak: ["ranged", "rangedWeapon"],
      twak: ["ranged", "thrownWeapon", "rangedWeapon"],
      rcman: ["ranged"],
      mwak: ["melee", "meleeWeapon"],
      msak: ["melee", "meleeSpell"],
      mcman: ["melee"],
    };

    const isAttack = this.action.hasAttack ?? false;

    const notes = [];
    // Add actor notes for attacks
    if (this.actor && isAttack) {
      notes.push(...(await actor.getContextNotesParsed("attack", { rollData })));
      for (const subTarget of typeMap[type]) {
        notes.push(...(await actor.getContextNotesParsed(subTarget, { rollData })));
      }
    }

    // Add item notes
    if (this.item?.system.notes) {
      for (const note of Object.values(this.item?.system.notes)) {
        if (note.type === "footer") notes.push({ text: note.text });
      }
    }

    // Add action notes
    if (this.action.notes.footer) {
      notes.push(...this.action.notes.footer.map((text) => ({ text })));
    }

    // Add CMB notes
    if (this.action.isCombatManeuver) {
      notes.push(
        ...((await actor?.getContextNotesParsed("cmb", { rollData })) ?? []),
        ...((await actor?.getContextNotesParsed(`cmb.${this.action.maneuverType}`, { rollData })) ?? []),
      );
    }

    if (isAttack) {
      const hasCritConfirm = this.shared.attacks.some((atk) => !!atk.chatAttack?.hasCritConfirm);
      if (hasCritConfirm) notes.push(...((await actor?.getContextNotesParsed("critical", { rollData })) ?? []));
    }

    // Add PF1e-Next metamagic footnote summary when cast with an active metamagic overlay
    if (this.shared.config.pf1NextMetamagic?.summaryLabel) {
      notes.push({ text: `Metamagic: ${this.shared.config.pf1NextMetamagic.summaryLabel}` });
    }

    this.shared.templateData.footnotes = notes;
  }

  async addEmptyAttack() {
    const attack = new pf1.components.ChatAttack(this.action, {
      rollData: this.shared.rollData,
      primaryAttack: this.shared.primaryAttack,
      actionUse: this,
    });

    // Add to list
    this.shared.chatAttacks.push(attack);
  }

  /**
   * Add effect notes for each individual attack.
   *
   * @returns {Promise<void>}
   */
  async addEffectNotes() {
    const promises = this.shared.chatAttacks
      .filter((attack) => attack.type !== "manyshot")
      .map((attack) => attack.addEffectNotes({ rollData: this.shared.rollData }));

    return Promise.all(promises);
  }

  /**
   * Enrich effect notes.
   *
   * @returns {Promise<void>}
   */
  async enrichEffectNotes() {
    const promises = this.shared.chatAttacks.map((attack) => attack.setEffectNotesHTML());

    return Promise.all(promises);
  }

  /**
   * Prompts the user to select targets on the canvas.
   *
   * @returns {Promise<TargetSelectorResponse|boolean>} Selected targets, true if there is no canvas to select on,
   *   or null if the selection was cancelled.
   */
  async promptTargetSelector() {
    if (!canvas.scene) return true;

    const source = this.shared.token;
    if (!source) ui.notifications.warn("PF1.Error.NoTokenForTargetSelection", { localize: true });

    const { item, action, actor } = this;

    const subject = action?.name && action.name !== item.name
      ? _loc("PF1.Application.TargetSelector.Subject", { action: action.name, item: item.name })
      : item.name;

    const title = actor
      ? _loc("PF1.Application.TargetSelector.TitleOwned", { subject, actor: actor.name })
      : _loc("PF1.Application.TargetSelector.TitleIsolated", { subject });

    const result = await pf1.applications.TargetSelector.wait({
      source,
      // Max range, not a single increment. `null` when the action has no range units.
      range: this.action.maxRange ?? Infinity,
      // `0` is the action data's "no limit".
      maxTargets: this.shared.maxTargets || Infinity,
      spacing: pf1.utils.convertDistance(this.shared.targetSpacing)[0],
      window: { title },
    });

    if (result) {
      this.shared.targetProblems = result.problems
        .map(({ targetId, sourceId, problem, distance }) => ({
          uuid: canvas.tokens.get(targetId)?.document.uuid,
          type: problem,
          distance,
          name: sourceId ? canvas.tokens.get(sourceId)?.name : undefined,
        }))
        .filter((problem) => problem.uuid);
    }

    return result;
  }

  /**
   * Prompts the user to place area templates
   *
   * @returns {Promise<boolean>} True if the placement process was skipped or successful, false if cancelled.
   */
  async promptAreaPlacement() {
    if (!this.shared.config.areaTemplate || !canvas.scene) return true;

    const { templateCount } = this.shared.config;
    if (templateCount <= 0) {
      ui.notifications.warn("PF1.Application.ActionUse.TemplatePlacementCountIsZeroOrNegative", { localize: true });
      return false;
    }

    const selfOrigin = this.shared.config.templateCount === 1 && this.token && this.action.areaTemplate.origin.self;
    const autoPlace = selfOrigin && this.action.areaTemplate.type === "circle";

    // eslint-disable-next-line no-unused-vars
    using _mad = autoPlace ? null : new pf1.utils.internal.MinimizeApps();

    let progressMessage;
    if (templateCount > 1) {
      // Display progress message if we're placing more than one template
      progressMessage = ui.notifications.info("", { progress: true, console: false });
    }

    const endProcess = () => {
      // Clean up after template placement has been completed or cancelled
      if (progressMessage) progressMessage.remove();
    };

    let isSuccess = true;
    try {
      let template = this.shared.template;
      while (!template || template.shapes.length < templateCount) {
        const placedTemplates = template?.shapes.length ?? 0;
        progressMessage?.update({
          message: "PF1.Application.ActionUse.PlacingTemplateXOfY",
          format: {
            current: placedTemplates + 1,
            total: templateCount,
          },
          pct: placedTemplates / templateCount,
        });

        const result = await this.placeArea({ autoPlace, selfOrigin });

        if (result === null) {
          // Measure has been cancelled with right click. Undo last placed template,
          // and cancel action if no templates are left, otherwise prompt again.
          if (template) {
            if (template.shapes.length === 0) {
              await template.delete();
              isSuccess = false;
              break;
            }
            else {
              await template.update({
                shapes: template.toObject().shapes.slice(0, -1),
              });
            }
            continue;
          }
          else {
            ui.notifications.warn("PF1.Application.ActionUse.TemplatePlacementAborted", { localize: true });
            isSuccess = false;
            break;
          }
        }

        // Template has been placed with Shift+Click or it can not be created, end placement.
        if (result === false) {
          console.debug("PF1 | Action-Use | Template placement ended prematurely, resuming action resolution.");
          break;
        }

        // Add shape to existing
        if (template) {
          await template.update({
            shapes: [...template.toObject().shapes, result.toObject().shapes[0]],
          });
        }
        // Create region template
        else {
          const scene = result.parent;
          this.shared.template = await CONFIG.Region.documentClass.create(result.toObject(), { parent: scene });
          template = this.shared.template;
        }
      }
    }
    finally {
      endProcess();
    }

    return isSuccess;
  }

  /**
   * Get shape data
   *
   * @internal
   * @param {string} type - Shape type
   * @param {number} distance - Distance in pixels
   * @returns {Partial<foundry.data.ShapeData>}
   */
  #getShapeData(type, distance) {
    const gridBased = true; // Required for correct sizing, but it causes ugly outline

    switch (type) {
      case "rectangle":
      case "rect":
        return {
          type: "rectangle",
          x: 0,
          y: 0,
          gridBased,
          height: distance,
          width: distance,
        };
      case "ray":
      case "line":
        return {
          type: "line",
          x: 0,
          y: 0,
          gridBased,
          length: distance,
          width: canvas.grid.distance * canvas.dimensions.distancePixels,
        };
      case "cone":
        return {
          type: "cone",
          angle: 90,
          x: 0,
          y: 0,
          gridBased,
          radius: distance,
        };
      case "circle":
        return {
          type: "circle",
          x: 0,
          y: 0,
          gridBased,
          radius: distance,
        };
    }
    throw new Error(`Invalid shape type "${type}"`);
  }

  /**
   * Prompts the user to place an area.
   *
   * @param {object} [options]
   * @param {boolean} [options.autoPlace]
   * @param {boolean} [options.selfOrigin]
   * @returns {Promise<foundry.documents.RegionDocument | false | null>} Region for placed area, false if cancelled, and null if placement was rejected.
   */
  async placeArea({ autoPlace = false, selfOrigin = false } = {}) {
    const mt = this.action.areaTemplate;

    // Determine size (in feet)
    let distance = RollPF.safeRollSync(mt.size, this.rollData).total;
    if (distance <= 0) throw new Error(`Area template size is invalid: ${distance}`);

    // Apply system of units conversion and convert to pixels
    distance = pf1.utils.convertDistance(distance)[0] * canvas.dimensions.distancePixels;

    // Abort template placement when it exceeds scene size
    const { width, height } = canvas.scene.dimensions;
    const maxDist = Math.max(width, height);
    if (distance > maxDist) {
      // TODO: Print notification about template placement skipping due to excessive size
      console.debug("PF1 | Action-Use | Area size exceeds maximum size", { distance: distance, maximum: maxDist });
      return false;
    }

    const shapeData = this.#getShapeData(mt.type, distance);

    // Handle self-originated areas, but only if there's just one along with few other constraints.
    // These behave like Foundry's emanation shape regardless what the PF1's name for them is.
    let attachment;
    if (selfOrigin) {
      // Attach only with emanations from self
      if (this.action.areaTemplate.expansion === "emanation") {
        attachment = { token: this.token.id };
      }
      // Convert circles to emanations only if autoplacing circles
      if (autoPlace && ["burst", "emanation"].includes(this.action.areaTemplate.expansion)) {
        shapeData.type = "emanation";
        const { x, y, width, height, shape } = this.token._source;
        shapeData.base = { type: "token", x, y, width, height, shape };
      }
    }

    // Region data
    // TODO: Allow script calls access to this pre-placement
    const templateData = {
      name: `${this.item.name} (${this.action.name})`,
      color: mt.color ?? game.user.color,
      // texture: mt.texture, // Not supported by core anymore
      shapes: [shapeData],
      highlightMode: "coverage",
      displayMeasurements: false,
      visibility: CONST.REGION_VISIBILITY.ALWAYS,
      restriction: { enabled: true, type: "move", priority: 0 },
      attachment,
      // elevation: { bottom: 0, top: null },
      levels: [canvas.level.id], // TODO: Support templates ignoring levels?
      flags: {
        "pf1-next": {
          created: game.time.worldTime,
          combat: undefined,
          round: undefined,
          duration: undefined,
          origin: {
            uuid: this.action.uuid,
          },
          targeting: undefined,
        },
      },
    };

    // Add targeting info
    if (this.shared.useTargets) {
      templateData.flags["pf1-next"].targeting = {
        enabled: true,
        disposition: this.shared.targetDisposition,
      };
    }

    // Set associated combat details
    const combatants = this.actor?.getCombatants() ?? [];
    if (combatants?.length) {
      /** @type {pf1.documents.CombatPF} */
      const combat = combatants[0].combat;
      templateData.flags["pf1-next"].combat = combat.id;
      templateData.flags["pf1-next"].round = combat.round;
      templateData.flags["pf1-next"].initiative = combat.initiative;
    }

    if (this.action.duration.units) {
      const duration = await this.action.getDuration({ rollData: this.rollData });
      if (duration !== null)
        templateData.flags["pf1-next"].duration = duration;
    }

    let endEarly = false;

    const placementOptions = {
      create: false,
      allowEmpty: true,
      onRotate: this.constructor._onTemplateRotate,
      preConfirm: function ({ event } = {}) {
        endEarly = event.shiftKey;
      },
    };

    pf1.utils.internal.callHook("pf1.action.template.configure", this, templateData, placementOptions);

    // Process actual placement
    let result;
    if (autoPlace) {
      result = new pf1.documents.RegionDocumentPF(templateData, { parent: canvas.scene });
      // Adjust shape position
      if (selfOrigin) result.shapes[0].move(this.token.getMovementOrigin(this.token._source));
    }
    else {
      result = await canvas.regions.placeRegion(templateData, placementOptions);
    }

    // Shift held, signal premature end for placement.
    if (endEarly) return false;
    if (!result) throw new Error("Region placement failed");

    // Normal workflow cancellation
    if (result.shapes.length === 0) return null;

    return result;
  }

  /**
   * Rotation handler for area template placement
   *
   * @protected
   * @category Area Templates
   * @param {AreaPlacementContext} options
   * @returns {false} - Always overrides Foundry handling
   */
  static _onTemplateRotate(options) {
    const { event, shape, precise } = options;
    const isHex = canvas.grid.isHexagonal;

    let interval;
    switch (shape.type) {
      case "line":
        interval = precise ? 15 : (isHex ? 30 : 45);
        break;
      default:
        interval = precise ? (isHex ? 30 : 45) : (isHex ? 60 : 90);
        break;
    }

    const delta = interval * Math.sign(event.delta);
    shape.rotate((shape.rotation + delta).toNearest(interval) - shape.rotation);
    return false;
  }

  /**
   * Dice So Nice (DSN) integration.
   *
   * @internal
   * @category Module Integration
   */
  async handleDiceSoNice() {
    if (!game.settings.get(PF1CONST.SYSTEM_ID, "integration").diceSoNice) return;
    if (!game.dice3d?.isEnabled()) return;

    // Define fake chat message for DSN common visibility options for whole attack
    const messageData = {
      speaker: ChatMessage.getSpeaker({ actor: this.actor, token: this.token ?? this.actor?.token }),
    };
    ChatMessage.applyMode(messageData, this.shared.config.messageMode);

    // Generate dice groups for DSN
    /** @type {PoolTerm[]} */
    const pools = [];

    for (const atk of this.shared.chatAttacks) {
      // Create PoolTerm for attack and damage rolls
      const attackPool = new foundry.dice.terms.PoolTerm();
      if (atk.attack) attackPool.rolls.push(atk.attack);
      if (atk.damage?.rolls?.length) attackPool.rolls.push(...atk.damage.rolls);

      // Create PoolTerm for crit confirmation and crit damage rolls
      const critPool = new foundry.dice.terms.PoolTerm();
      if (atk.hasCritConfirm) critPool.rolls.push(atk.critConfirm);
      if (atk.critDamage?.rolls?.length) critPool.rolls.push(...atk.critDamage.rolls);

      // Add non-empty pools to the array of rolls to be displayed
      if (attackPool.rolls.length) pools.push(attackPool);
      if (critPool.rolls.length) pools.push(critPool);
    }

    if (pools.length === 0) return;

    const skipRolls = game.settings.get("dice-so-nice", "immediatelyDisplayChatMessages");
    const mergeRolls = game.settings.get("dice-so-nice", "enabledSimultaneousRolls");

    // Use try to make sure a chat card is rendered even if DsN fails. Unreliable.
    try {
      const whisper = messageData.whisper?.length ? messageData.whisper : undefined; // DSN does not like empty array for whisper

      const promises = [];

      for (const pool of pools) {
        const p = game.dice3d.showForRoll(pool, game.user, true, whisper, messageData.blind);
        if (mergeRolls === false) await p; // Wait in sequence
        promises.push(p);
      }

      // Wait for rolls to finish before showing the chat card
      if (skipRolls === false) await Promise.all(promises);
    }
    catch (e) {
      console.error(e);
    }
  }

  /**
   * Adds an attack's chat card data to the shared object.
   */
  async getMessageData() {
    if (this.shared.chatAttacks.length === 0) return;

    const { rollData, templateData } = this.shared;

    // Create chat template data
    foundry.utils.mergeObject(templateData, {
      name: this.item.name,
      header: {
        image: this.action.img || this.item.img,
      },
    });

    templateData.attacks = this.shared.chatAttacks.map((o) => o.finalize());

    const actor = this.actor,
      token = this.token ?? actor?.token;

    // Set chat data
    foundry.utils.mergeObject(this.shared.messageData, {
      type: "action",
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      speaker: ChatMessage.getSpeaker({ actor, token }),
      system: {},
    });

    const { messageData } = this.shared;

    // Set attack sound
    if (this.action.soundEffect) messageData.sound = this.action.soundEffect;
    // Set dice sound if neither attack sound nor Dice so Nice are available
    else if (!game.settings.get(PF1CONST.SYSTEM_ID, "integration").diceSoNice || !game.dice3d?.isEnabled())
      messageData.sound = CONFIG.sounds.dice;

    // Get extra text
    const extraText = await this.enrichNotes(templateData.footnotes, "PF1.CardNotes.footer.many", "footnotes");

    // Enrich effect notes
    await this.enrichEffectNotes();

    const itemChatData = await this.item.system.getChatData({
      actionId: this.action.id,
      chatcard: true,
      rollData: this.shared.rollData,
    });

    // Non-spells should not display header
    if (this.item.type !== "spell") {
      delete itemChatData.headerDescription;
    }

    const properties = itemChatData.properties;

    // Get properties
    // TODO: Object format

    const commonProps = properties.find((i) => i.id === "common").value;

    const genericProperties = this.addGenericPropertyLabels();
    if (genericProperties.length > 0) {
      commonProps.push(...formatTextNotes(genericProperties));
    }

    // Get combat properties
    if (game.combat) {
      // TODO: Object format
      const combatProps = this.addCombatPropertyLabels();

      if (combatProps.length > 0) {
        properties.push({
          header: _loc("PF1.Card.Combat.Header"),
          value: formatTextNotes(combatProps),
          css: "combat-properties",
        });
      }
    }

    // Add CL notes
    if (this.item.type === "spell" && actor) {
      const clNotes = await actor.getContextNotesParsed(`spell.cl.${this.item.system.profile}`, { rollData });

      if (clNotes.length) {
        properties.push({
          header: _loc("PF1.CLNotes"),
          css: "cl-notes",
          value: clNotes,
        });
      }

      const school = this.item.system.school;
      if (school) {
        // Add DC School notes
        const dcSchoolNotes = await actor.getContextNotesParsed(`dc.school.${school}`, { rollData });
        if (dcSchoolNotes.length) {
          properties.push({
            header: _loc("PF1.DCSchoolNotes", { school: pf1.config.spellSchools[school] }),
            css: "dc-notes",
            value: dcSchoolNotes,
          });
        }
        // Add CL School notes
        const clSchoolNotes = await actor.getContextNotesParsed(`cl.school.${school}`, { rollData });
        if (clSchoolNotes.length) {
          properties.push({
            header: _loc("PF1.CLSchoolNotes", { school: pf1.config.spellSchools[school] }),
            css: "cl-notes",
            value: clSchoolNotes,
          });
        }
      }
    }

    // Parse template data
    const identified = this.item.system.identified !== false;
    const name = identified ? `${this.item.name} (${this.action.name})` : this.item.getName(true);
    Object.assign(templateData, {
      name,
      tokenUuid: token?.uuid,
      actionId: this.action?.id,
      extraText,
      identified,
      description: {
        normal: itemChatData.unidentifiedDescription,
        identified: itemChatData.identifiedDescription,
      },
      summaryOnly: itemChatData.summaryOnly,
      summary: itemChatData.summary,
      actionDescription: itemChatData.actionDescription,
      headerDescription: itemChatData.headerDescription,
      footerDescription: itemChatData.footerDescription,
      properties: properties.filter((p) => p.value.length),
      item: this.item.toObject(),
      actor,
      token,
      scene: canvas.scene?.id,
      hasSave: this.action.hasSave,
      rollData: this.shared.rollData,
      save: {
        dc: this.shared.saveDC,
        type: this.shared.save,
        label: _loc("PF1.Chat.Buttons.Save", {
          type: pf1.config.savingThrows[this.shared.save]?.label,
          dc: this.shared.saveDC.toString(),
        }),
        gmSensitiveLabel: _loc("PF1.Chat.Buttons.SaveMasked", {
          save: pf1.config.savingThrows[this.shared.save]?.label,
        }),
      },
    });

    // Add range info
    const maxRange = this.action.getRange({ type: "max", rollData });
    if (maxRange > 0) {
      const single = this.action.getRange({ type: "single", rollData });
      const minRange = this.action.getRange({ type: "min", rollData });
      // Record ranges in grid cells
      // TODO: Record this in the system data instead
      templateData.range = {
        single: pf1.utils.getStandardDistance(single)[0],
        max: pf1.utils.getStandardDistance(maxRange)[0],
        min: pf1.utils.getStandardDistance(minRange)[0],
        increments: this.action.range.maxIncrements,
        units: this.action.range.units,
      };

      const units = pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;

      const rangeUnits = this.action.range.units;
      if (["melee", "touch", "reach", "close", "medium", "long"].includes(rangeUnits)) {
        templateData.rangeLabel = pf1.config.distanceUnits[rangeUnits];
        templateData.rangeLabel += ` (${_loc("PF1.Range.Format", { distance: maxRange, units })})`;
        templateData.rangeLabel = _loc("PF1.RangeNote", {
          distance: templateData.rangeLabel,
          units: "", // HACK
        });
      }
      else {
        templateData.rangeLabel = _loc("PF1.RangeNote", { distance: maxRange, units });
      }
    }

    // Add spell info
    if (this.item.type === "spell" && actor) {
      // Spell failure
      if (this.item.system.components.somatic) {
        /** @type {pf1.documents.ItemPF<pf1.models.item.SpellcastingModel>} */
        const profile = this.item.system.getProfile()?.system;
        if (profile?.asf?.enabled && profile?.asf?.total > 0) {
          const roll = await RollPF.safeRoll("1d100");
          templateData.spellFailureRate = profile.asf.total;
          templateData.spellFailure = roll.total;
          templateData.spellFailureRoll = roll;
          templateData.spellFailureSuccess = roll.total > profile.asf.total;
        }
      }
      // Caster Level Check
      templateData.casterLevelCheck = this.shared.config.clCheck;
      // Concentration check
      templateData.concentrationCheck = this.shared.config.concentration;
    }

    // Generate metadata
    const metadata = this.generateChatMetadata();

    // Get target info
    if (!game.settings.get(PF1CONST.SYSTEM_ID, "disableAttackCardTargets")) {
      templateData.targets
        = this.shared.targets?.map((t) => {
          const src = t.document.texture.src;
          return {
            src,
            isVideo: foundry.helpers.media.VideoHelper.hasVideoExtension(src),
            actor: t.actor,
            token: t.document,
            uuid: t.document.uuid,
          };
        }) || [];
    }

    // TODO: Do not store these things in the message itself.
    if (identified === false) {
      metadata.item.identified = identified;
      metadata.item.name = this.item._source.name || this.item.name;
      metadata.action.name = this.action.name;
      if (itemChatData.identifiedDescription)
        metadata.item.description = itemChatData.identifiedDescription;
      if (itemChatData.actionDescription)
        metadata.action.description = itemChatData.actionDescription;
    }

    messageData.system = metadata;

    // Allow chat message pop-out
    foundry.utils.setProperty(messageData, "flags.core.canPopout", true);
  }

  /**
   * Enrich notes
   *
   * @param {Array<string>} notes - Notes
   * @param {string} title - Notes section title
   * @param {string} css - CSS selectors
   * @returns {Promise<string>} - Enriched HTML as text
   */
  async enrichNotes(notes, title, css) {
    if (notes.length === 0) return;

    const content = await foundry.applications.handlebars.renderTemplate(
      "systems/pf1-next/templates/chat/parts/item-notes.hbs",
      {
        notes,
        css,
        header: _loc(title),
      },
    );

    const enrichOptions = {
      rollData: this.shared.rollData,
      relativeTo: this.actor,
    };

    return CONFIG.ux.TextEditor.enrichHTML(content, enrichOptions);
  }

  #getMaterialName(materialId) {
    const material = pf1.registry.materials.get(materialId);
    if (material) return material.shortName || material.name;
    return materialId;
  }

  /**
   * Adds generic property labels to an attack's chat card.
   *
   * @todo Object format
   *
   * @returns {string[]} The resulting property labels.
   */
  addGenericPropertyLabels() {
    const { config } = this.shared;

    const properties = [];

    // Add actual cost
    const cost = this.shared.totalChargeCost;
    if (cost && !this.item.system.atWill) {
      if (this.item.type === "spell" && this.item.system.usesSpellPoints) {
        properties.push(`${_loc("PF1.SpellPoints.Cost")}: ${cost}`);
      }
      else {
        properties.push(`${_loc("PF1.Charge.Cost")}: ${cost}`);
      }
    }

    // Add conditions
    const conditions = [...this.actor.statuses]
      .map((id) => pf1.registry.conditions.get(id))
      .filter((c) => c?.showInAction)
      .map((c) => c.name);

    // Special case
    // TODO: Move this configuration to conditions registry
    if (this.actor.statuses.has("deaf") && this.item.type === "spell") {
      // TODO: Check if someone modified the conditions to show anyway?
      conditions.push(pf1.registry.conditions.get("deaf").name);
    }

    if (conditions.length) properties.push(...conditions);

    // Nonlethal
    if (this.action.nonlethal) properties.push(_loc("PF1.Nonlethal"));

    // Splash
    if (this.action.splash) properties.push(_loc("PF1.Splash"));

    if (config.touch) properties.push(_loc("PF1.TouchAttackShort"));

    // Add info for material
    const materialId = this.action.normalMaterial;
    if (materialId) {
      properties.push(this.#getMaterialName(materialId));
    }

    const materialAddons = this.action.addonMaterial;
    if (materialAddons?.size) {
      properties.push([...materialAddons].map((addon) => this.#getMaterialName(addon)));
    }

    const countAs = this.action.material?.countAs;
    if (countAs?.size) {
      properties.push([...countAs].map((casm) => this.#getMaterialName(casm)));
    }

    // Add info for alignments
    const alignments = ["good", "evil", "lawful", "chaotic"];
    const actionAlignments = this.action.alignments;
    const itemAlignments = this.item.system.alignments ?? {};
    for (const alignment of alignments) {
      if (actionAlignments[alignment] ?? itemAlignments[alignment]) {
        properties.push(_loc(`PF1.Alignments.${alignment[0]}`));
      }
    }

    // Add info for Power Attack to melee, Deadly Aim to ranged attacks
    if (this.shared.powerAttack) {
      if (config.powerAttack) properties.push(_loc("PF1.ChangeFlags.powerAttack"));
      else if (config.piranhaStrike) properties.push(_loc("PF1.ChangeFlags.piranhaStrike"));
      else if (config.deadlyAim) properties.push(_loc("PF1.ChangeFlags.deadlyAim"));
    }

    // Add info for Point-Blank shot
    if (config.pointBlankShot) {
      properties.push(_loc("PF1.ChangeFlags.pointBlankShot"));
    }

    // Rapid Shot penalizes the full attack even if its extra attack does not fire.
    if (config.rapidShot && this.shared.fullAttack) properties.push(_loc("PF1.ChangeFlags.rapidShot"));

    // Add Armor Check Penalty's application to attack rolls info
    if (this.item.hasAttack && this.shared.rollData.attributes?.acp?.attackPenalty > 0)
      properties.push(_loc("PF1.ACP.Label"));

    // Add conditional names to tags
    for (const condId of this.shared.conditionals) {
      const cond = this.action.conditionals.get(condId);
      properties.push(cond.name || cond.id);
    }

    // Add Wound Thresholds info
    if (this.shared.rollData.attributes?.woundThresholds?.level > 0)
      properties.push(pf1.config.woundThresholdConditions[this.shared.rollData.attributes.woundThresholds.level]);

    return properties;
  }

  /**
   * Attacks includes one of given type
   *
   * @param {string} type
   * @returns {boolean}
   */
  haveAttackType(type) {
    return this.shared.attacks.some((a) => a.type === type);
  }

  /**
   * Adds combat property labels to an attack's chat card.
   *
   * @todo Object format
   *
   * @returns {string[]} The resulting property labels.
   */
  addCombatPropertyLabels() {
    const properties = [];

    // Add round info
    properties.push(_loc("PF1.Card.Combat.Round", { round: game.combat.round }));

    return properties;
  }

  /**
   * Generates metadata for this attack for the chat card to store.
   *
   * @returns {object} The resulting metadata object.
   */
  generateChatMetadata() {
    const metadata = {
      actor: this.actor.uuid,
      item: { id: this.item.id },
      action: { id: this.action.id },
      combat: undefined,
      template: this.shared.template?.uuid,
      rolls: {
        attacks: [],
      },
      targets: this.shared.targets?.map((t) => t.document.uuid) || [],
      targetProblems: this.shared.targetProblems.length ? this.shared.targetProblems : undefined,
      config: {
        critMult: this.shared.rollData.critMult,
        material: undefined,
      },
    };

    // Gather material info
    const materials = new Set();
    const materialId = this.action.normalMaterial;
    if (materialId) materials.add(materialId);
    const materialAddons = this.action.addonMaterial;
    if (materialAddons.size) {
      for (const madd of materialAddons) materials.add(madd);
    }
    const countAs = this.action.material.countAs;
    if (countAs.size) {
      for (const casm of countAs) materials.add(casm);
    }
    if (materials.size) metadata.config.material = [...materials];

    // Mark as nonlethal
    if (this.action.nonlethal) metadata.config.nonlethal = true;

    // Cache effective CL and SL for this action
    metadata.config.cl = this.shared.rollData.cl;
    if (this.item.type === "spell") metadata.config.sl = this.shared.rollData.sl;

    if (this.actor && game.combat?.combatants.some((c) => c.actor === this.actor)) {
      metadata.combat = game.combat.id;
    }

    // Add attack rolls
    for (let idx = 0; idx < this.shared.chatAttacks.length; idx++) {
      const atk = this.shared.chatAttacks[idx];
      const rolls = { attack: null, damage: [], critConfirm: null, critDamage: [] };
      // Add attack roll
      if (atk.attack) rolls.attack = atk.attack.toJSON();
      // Add damage rolls
      if (atk.damage.rolls.length) {
        for (let dIdx = 0; dIdx < atk.damage.rolls.length; dIdx++) {
          const damageRoll = atk.damage.rolls[dIdx];
          rolls.damage[dIdx] = damageRoll.toJSON();
        }
      }
      // Add critical confirmation roll
      if (atk.critConfirm) rolls.critConfirm = atk.critConfirm.toJSON();
      // Add critical damage rolls
      if (atk.critDamage.rolls.length) {
        for (let dIdx = 0; dIdx < atk.critDamage.rolls.length; dIdx++) {
          const damageRoll = atk.critDamage.rolls[dIdx];
          rolls.critDamage[dIdx] = damageRoll.toJSON();
        }
      }

      // Record used ammo ID and quantity
      if (atk.ammo?.id) {
        rolls.ammo = {
          id: atk.ammo.id,
          quantity: this.action.ammo.cost,
          misfire: atk.ammo.misfire ?? false,
        };
      }

      metadata.rolls.attacks[idx] = rolls;
    }

    // Add miscellaneous metadata
    if (this.shared.saveDC) metadata.save = { dc: this.shared.saveDC, type: this.shared.save };
    if (this.item.type === "spell") {
      metadata.spell = {
        cl: this.shared.rollData.cl,
        sl: this.shared.rollData.sl,
        ...(Number.isInteger(this.shared.config.pf1NextMetamagic?.effectiveSlotLevel)
          ? { slotLevel: this.shared.config.pf1NextMetamagic.effectiveSlotLevel }
          : {}),
      };
    }
    if (this.shared.config.pf1NextMetamagic) {
      metadata.pf1NextMetamagic = this.shared.config.pf1NextMetamagic;
    }

    return metadata;
  }

  /**
   * Executes the item's script calls.
   *
   * @param {"use" | "postUse"} [category="use"] Script call category
   * @returns {Awaited<ReturnType<pf1.documents.ItemPF["_executeScriptCalls"]>>}
   */
  async executeScriptCalls(category) {
    if (!category) throw new Error("No script category specified!");

    return this.item._executeScriptCalls(category, {}, this.shared);
  }

  /**
   * Posts the attack's chat card.
   *
   * @returns {Promise<void>}
   */
  async postMessage() {
    if (pf1.utils.internal.callOldHook("pf1PreDisplayActionUse", "pf1.action.message", true, this) === false) return;
    if (Hooks.call("pf1.action.message.configure", this) === false) return;

    // Return early if no chat message is to be provided
    if (this.shared.chatMessage === false) return;

    // Show chat message
    const enrichOptions = {
      rollData: this.shared.rollData,
      secrets: false,
      relativeTo: this.actor,

      // Can be left for chat message enrichment
      links: false,
      embeds: false,
      documents: false,

      // Following are enabled due to roll data differences
      rolls: true,
      custom: true,
    };

    const content = await foundry.applications.handlebars.renderTemplate(
      this.shared.chatTemplate,
      this.shared.templateData,
    );

    const { messageData } = this.shared;

    // Enrich descriptions
    messageData.content = await CONFIG.ux.TextEditor.enrichHTML(content, enrichOptions);

    const metadata = messageData.system;
    if (metadata.item?.description) {
      metadata.item.description = await CONFIG.ux.TextEditor.enrichHTML(metadata.item.description, enrichOptions);
    }
    if (metadata.action?.description) {
      metadata.action.description = await CONFIG.ux.TextEditor.enrichHTML(metadata.action.description, enrichOptions);
    }

    // Prevent IC message mode
    if (this.shared.config.messageMode === pf1.const.messageMode.ic)
      this.shared.config.messageMode = pf1.const.messageMode.public;

    ChatMessage.applyMode(messageData, this.shared.config.messageMode);
    /** @type {pf1.documents.ChatMessagePF<pf1.models.chat.ActionMessageModel>} */
    const result = await ChatMessage.create(messageData);

    this.shared.message = result;
  }

  /**
   * Collect valid targets.
   */
  async getTargets() {
    // Get targets from template, and if no template is present, from explicitly targeted tokens list

    /** @type {Set<pf1.canvas.TokenPF>} */
    let targets = new Set();

    const template = this.shared.template;
    if (template) {
      const tokens = template.getTokensWithin();
      for (const token of tokens) {
        targets.add(token);
      }
    }
    // If no targets were found, use the current user targets
    else {
      targets = new Set(game.user.targets);
    }

    // Filter targets
    targets = await this._filterTargets(targets);

    this.shared.targets = targets;
  }

  /**
   * Filter targets based on its combatant state and on the action targets properties.
   * Used by {@link getTargets}.
   *
   * @param {Set<pf1.canvas.TokenPF>} targets - List of targets to filter.
   * @returns {Set<pf1.canvas.TokenPF>} Filtered targets.
   */
  async _filterTargets(targets) {
    // Ignore defeated and secret tokens
    targets = targets.filter((t) => t.combatant?.isDefeated !== true);

    // Filter by disposition
    if (this.shared.targetDisposition) {
      targets = targets.filter((t) => t.document.disposition === this.shared.targetDisposition);
    }

    // Filter by target limit and prompt dialog if exceeded
    const limit = this.shared.maxTargets;
    if (limit && targets.size > limit) {
      /** @type {pf1.documents.TokenDocumentPF[]} */
      let selectedTargets = await pf1.utils.dialog.getToken(
        {
          reference: this.token,
          tokens: targets
            .map((t) => t.document)
            .filter((t) => t.disposition !== CONST.TOKEN_DISPOSITIONS.SECRET || game.user.isGM),
          multiple: true,
          maximum: limit,
          // We select the first occurrences from the set as default selected targets
          selected: [...targets].slice(0, limit).map((t) => t.id),
        },
        // Ignore both neutral and secret
        [CONST.TOKEN_DISPOSITIONS.NEUTRAL, CONST.TOKEN_DISPOSITIONS.SECRET],
      );

      // If the user cancels (return `null`) we don't modify the targets
      if (selectedTargets) {
        // `multiple: true` should always ensure an array is returned but just in case
        if (!Array.isArray(selectedTargets)) selectedTargets = [selectedTargets];
        targets = new Set(selectedTargets.map((t) => t.object).filter(Boolean));
      }
    }

    return targets;
  }

  /**
   * Armor as DR defense DC determination.
   *
   * @remarks
   * - Does not account for critical feats.
   * - Does not account for size difference between target and attacker.
   *
   * @param {pf1.dice.D20RollPF} attack - Attack roll
   * @returns {pf1.dice.RollPF} - Defense DC
   */
  getDefenseDC(attack) {
    const parts = this._getDefenseDCParts(attack);
    return RollPF.safeRollSync(parts.join(" + "));
  }

  /**
   * @private
   * @param {pf1.dice.D20RollPF} attack - Attack roll
   * @returns {Array<string>} - DC parts
   */
  _getDefenseDCParts(attack) {
    const parts = [];

    // Determine check
    const check = attack.d20.total;
    parts.push(`${check}[${_loc("PF1.Roll.Check.Label")}]`);

    // Locate used BAB (accounts for overrides)
    const babIdent = _loc("PF1.BAB.Label");
    const bab = attack.terms.find((t) => t.flavor === babIdent)?.number ?? 0;
    parts.push(`${Math.floor(bab / 2)}[${_loc("PF1.BAB.Half")}]`);

    return parts;
  }

  async prepareChargeCost() {
    const rollData = this.shared.rollData;
    const mmSlotLevel = this.shared.config.pf1NextMetamagic?.effectiveSlotLevel;
    const chargeRollData = this.item?.type === "spell"
      && this.item.system?.usesSpellPoints
      && Number.isInteger(mmSlotLevel)
      ? { ...rollData, sl: mmSlotLevel }
      : rollData;

    // Determine charge cost (Spell Points scale off effective metamagic slot level while Save DC keeps rollData.sl)
    const baseCostRoll = await this.action.getChargeCost({ rollData: chargeRollData });
    const baseCost = baseCostRoll?.total || 0;

    // Bonus cost, e.g. from a conditional modifier
    const bonusCost = this.shared.rollData.chargeCostBonus ?? 0;

    let cost = baseCost + bonusCost;

    // Override cost
    if (Number.isFinite(this.shared.cost)) cost = this.shared.cost;

    // Save chargeCost as rollData entry for anything else
    this.rollData.chargeCost = cost;
  }

  /**
   * Process everything
   *
   * @returns {Promise<ActionUse | pf1.components.ActionUseData | void>}
   */
  async process() {
    const shared = this.shared;

    const action = this.action,
      item = this.item;

    // Check requirements for item
    let reqErr = await this.checkRequirements();
    if (reqErr > 0) {
      return {
        error: reqErr,
        get code() {
          return this.error;
        },
      };
    }

    await this.autoSelectAmmo();

    // Get new roll data
    this.getRollData();
    const rollData = this.rollData;

    shared.config.templateCount = action.areaTemplate.count?.length ? RollPF.safeRollSync(action.areaTemplate.count, this.rollData).total : 1;
    shared.targetSpacing
      = shared.config.targetSpacing ?? RollPF.safeRollSync(action.targets.spacing || "0", this.rollData).total;
    shared.maxTargets = RollPF.safeRollSync(action.targets?.limit || "0", this.rollData).total;

    // Prepare target-dependent context
    this.prepareRange();

    // let modules modify the ActionUse before attacks are rolled
    pf1.utils.internal.callOldHook("pf1CreateActionUse", "pf1.action.init", false, this);
    Hooks.callAll("pf1.action.init", this);

    await this.generateAttacks();

    if (this._shouldShowDialog) {
      const result = await this.promptUse();
      if (result === false) {
        console.debug('PF1 | Action "%s (%s)" use cancelled in attack prompt.', this.item.name, this.action.name);
        return;
      }
    }

    // Apply configuration
    await this.applyConfig();

    if (!shared.attacks.length) {
      ui.notifications.warn("PF1.Application.ActionUse.NoMatchingAttacks", { localize: true });
      return;
    }

    // Filter out attacks without ammo usage (out of ammo)
    if (action.ammo.type && action.ammo?.cost > 0) {
      shared.attacks = this._filterAttacksByAmmo();
      if (shared.attacks.length === 0) {
        ui.notifications.error(_loc("PF1.AmmoUsage.Depleted"));
        return {
          error: pf1.const.ACTION_ERRORS.INSUFFICIENT_AMMO,
          get code() {
            return this.error;
          },
        };
      }
    }

    // Handle conditionals
    await this.handleConditionals();

    // Prepare charge cost
    await this.prepareChargeCost();

    // Filter out attacks without charge usage (out of charges)
    if (rollData.chargeCost !== 0 && this.shared.action.uses?.perAttack) {
      const cost = rollData.chargeCost;
      const charges = item.charges;

      for (const [index, atk] of shared.attacks.entries()) {
        if (charges >= (index + 1) * cost) atk.chargeCost = cost;
        else atk.chargeCost = null;
      }

      shared.attacks = shared.attacks.filter((o) => o.chargeCost !== null);
      if (shared.attacks.length === 0) {
        ui.notifications.error(_loc("PF1.Charge.Depleted"));
        return {
          error: pf1.const.ACTION_ERRORS.INSUFFICIENT_CHARGES,
          get code() {
            return this.error;
          },
        };
      }
    }

    // Check attack requirements, post-dialog
    reqErr = await this.checkAttackRequirements();
    if (reqErr > 0)
      return {
        error: reqErr,
        get code() {
          return this.error;
        },
      };

    // Prompt measure template
    const measureResult = await this.promptAreaPlacement();
    if (!measureResult) {
      console.debug('PF1 | Action "%s (%s)" cancelled during template placement.', this.item.name, this.action.name);
      return; // Action was cancelled
    }

    // Prompt target selection when no area is placed
    if (!shared.config.areaTemplate && shared.targetSpacing) {
      const targetSelectResult = await this.promptTargetSelector();
      if (!targetSelectResult) {
        console.debug('PF1 | Action "%s (%s)" cancelled during target selection.', this.item.name, this.action.name);
        return; // Action was cancelled
      }
      // `true` means the selector never ran.
      if (targetSelectResult !== true) shared.useTargets = true;
    }

    shared.useTargets ??= this.action.hasTargets;
    if (shared.useTargets && canvas.scene) {
      await this.getTargets();
    }

    // Generate chat attacks - leave this just before `pf1PreActionuse` hook call
    await this.generateChatAttacks();

    // Add notes after all attack info is generated
    await this.addEffectNotes();
    await this.addFootnotes();

    // Call itemUse hook and determine whether the item can be used based off that
    let denied = pf1.utils.internal.callOldHook("pf1PreActionUse", "pf1.action.configure", true, this) === false;
    denied ||= Hooks.call("pf1.action.configure", this) === false;
    if (denied) {
      await shared.template?.delete();
      console.debug('PF1 | Action "%s (%s)" cancelled in pre-action use hook.', this.item.name, this.action.name);
      return;
    }

    // Call script calls
    await this.executeScriptCalls("use");

    if (shared.reject) {
      await shared.template?.delete();
      console.debug('PF1 | Action "%s (%s)" cancelled by script call.', this.item.name, this.action.name);
      return;
    }

    const premessage_promises = [];
    // Handle Dice So Nice
    premessage_promises.push(this.handleDiceSoNice());

    // Subtract uses
    const ammoCost = this.action.ammo.cost;
    if (ammoCost !== 0) premessage_promises.push(this.subtractAmmo(ammoCost));

    let totalCost = rollData.chargeCost;
    if (this.action.uses.perAttack) {
      totalCost = 0;
      for (const atk of shared.attacks) {
        totalCost += atk.chargeCost || 0;
      }
    }
    if (totalCost !== 0) {
      shared.totalChargeCost = totalCost;
      const chargeOptions = Number.isInteger(shared.config.pf1NextMetamagic?.effectiveSlotLevel)
        ? { slotLevel: shared.config.pf1NextMetamagic.effectiveSlotLevel }
        : undefined;
      premessage_promises.push(this.item.addCharges(-totalCost, chargeOptions));
    }

    if (action.isSelfCharged)
      premessage_promises.push(action.update({ "uses.self.value": action.uses.self.value - 1 }));

    await Promise.all(premessage_promises);

    // Update remaining ammo for chat message display
    this.updateAmmoUsage();

    // Retrieve message data
    await this.getMessageData();

    // Post message
    let msgPromise = Promise.resolve(null);
    if (shared.chatMessage) {
      msgPromise = this.postMessage();
    }

    // Deselect targets
    if (game.settings.get(PF1CONST.SYSTEM_ID, "clearTargetsAfterAttack") && game.user.targets.size) {
      canvas.tokens?.setTargets([]);
    }

    // Wait for chat message to be created before continuing
    await msgPromise;

    // Call post-use script calls
    await this.executeScriptCalls("postUse");

    pf1.utils.internal.callOldHook("pf1PostActionUse", "pf1.action.finished", false, this, this.shared.message ?? null);
    Hooks.callAll("pf1.action.finished", this);

    console.debug('PF1 | Action "%s (%s)" completed.', this.item.name, this.action.name);
    return this;
  }

  /* ----- DEPRECATED ----- */

  /**
   * @deprecated - In favor of {@link ActionUseData#config}. To be removed with PF1 v13.
   * @category Deprecated
   * @returns {typeof this.shared.formData}
   */
  get formData() {
    foundry.utils.logCompatibilityWarning("ActionUse#formData is deprecated in favor of ActionUse#shared.config", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.shared.config;
  }
}
