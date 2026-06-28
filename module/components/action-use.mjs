import { ChatAttack } from "./chat-attack.mjs";
import { RollPF } from "@dice/roll.mjs";

const formatTextNotes = (notes) => notes?.map((text) => ({ text })) ?? [];

export class ActionUse {
  static TEMPLATES = [
    "systems/pf1/templates/internal/damage-type-visual.hbs",
    "systems/pf1/templates/chat/parts/attack-roll-header.hbs",
    "systems/pf1/templates/chat/parts/attack-roll-targets.hbs",
    "systems/pf1/templates/chat/parts/attack-roll-footer.hbs",
  ];

  /**
   * The actor this action use is based on.
   *
   * @type {ActorPF}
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
   * @type {Action}
   */
  action;

  /**
   * The shared data object holding all relevant data for this action use.
   *
   * @type {pf1.components.ActionData}
   */
  shared;

  /**
   * @param {pf1.components.ActionData} shared - The shared context for this action use
   */
  constructor(shared) {
    Object.defineProperties(this, {
      shared: { value: shared },
      item: { value: shared.item },
      action: { value: shared.action },
      actor: { value: shared.item.actor },
      token: { value: shared.token },
    });

    this._initialize();
    this._configure();

    foundry.utils.mergeObject(this.shared.formData, this.shared.config);

    this._addDeprecations();
  }

  /**
   * Initial setup
   *
   * @hidden
   * @internal
   */
  _initialize() {
    // Baseline
    const baseline = {
      enhancement: this.action.enhancementBonus,
    };

    // Overrides
    const { useOptions } = this.shared;
    const overrides = {
      enhancement: useOptions.enhancement,
    };

    const chFlags = this.actor?.changeFlags ?? new Set();

    // Initialize flags from use options and change flags
    const config = {
      // Base action
      fullAttack: useOptions.fullAttack ?? true,
      primaryAttack: useOptions.primaryAttack,
      damageAbilityMultiplier: useOptions.abilityMult ?? this.action._source.ability?.damageMult,
      skipAttacks: useOptions.skipAttacks ?? 0,
      held: useOptions.held ?? this.action.held,
      // Feats
      powerAttack: useOptions.powerAttack ?? chFlags.has("powerAttack"),
      deadlyAim: useOptions.deadlyAim ?? chFlags.has("deadlyAim"),
      piranhaStrike: useOptions.piranhaStrike ?? chFlags.has("piranhaStrike"),
      haste: useOptions.haste ?? chFlags.has("haste"),
      manyshot: useOptions.manyshot ?? chFlags.has("manyshot"),
      rapidShot: useOptions.rapidShot ?? chFlags.has("rapidShot"),
      pointBlankShot: useOptions.pointBlankShot ?? chFlags.has("pointBlankShot"),
      // Range
      rangeIncrement: useOptions.rangeIncrement ?? 1,
      rangeIncrementPenalty: useOptions.rangeIncrementPenalty ?? 2,
      touch: useOptions.touch ?? this.action.touch,
      // Situation
      flanking: useOptions.flanking,
      highGround: useOptions.highGround,
      charge: useOptions.charge,
      // Misc
      clCheck: useOptions.clCheck ?? this.item?.system.clCheck === true,
      measureTemplate: useOptions.measureTemplate,
      rollMode: this.shared.rollMode || game.settings.get("core", "rollMode"),
    };

    // Get either actual token or prototype token for origin disposition
    const sourceDisp = this.token?.disposition ?? this.actor?.prototypeToken.disposition;
    const hostile = CONST.TOKEN_DISPOSITIONS.HOSTILE;
    const friendly = CONST.TOKEN_DISPOSITIONS.FRIENDLY;
    const targetDisp = this.action.targets?.disposition;
    const disposition =
      targetDisp && [hostile, friendly].includes(sourceDisp)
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

    // Disable power attack and its ilk when inappropriate
    if (this.action.isRanged) {
      config.piranhaStrike = false;
      config.powerAttack = false;
    } else {
      config.deadlyAim = false;
    }

    if (!this.action.hasDamage) {
      config.piranhaStrike = false;
      config.powerAttack = false;
      config.deadlyAim = false;
    }

    if (!this.action.isRanged) {
      config.pointBlankShot = false;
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
      "measure-template": "measureTemplate",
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
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          });
          return this[replacement];
        },
        set(v) {
          foundry.utils.logCompatibilityWarning(`"${prior}" action flag is deprecated in favor of "${replacement}"`, {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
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

    const d20 = this.shared.dice;
    // TODO: Move this standard roll obfuscation to dialog handling
    rollData.d20 = d20 === pf1.dice.D20RollPF.standardRoll ? "" : d20;

    // Init values
    rollData.dcBonus ||= 0;
    rollData.chargeCost ||= 0;
    rollData.chargeCostBonus ||= 0;

    rollData.critMultBonus ||= 0;

    this.shared.rollData = rollData;
  }

  /**
   * Creates and renders an attack roll dialog, and returns a result.
   *
   * @returns {Promise<ActionFormData | null>} - Attack dialog result or null if cancelled.
   */
  async promptUse() {
    return pf1.applications.ActionDialog.wait(this);
  }

  /**
   * Apply configuration from form data
   */
  applyConfig() {
    const { formData, rollData, config } = this.shared;

    formData.rangePenalty ??= (formData.rangeIncrement - 1) * formData.rangeIncrementPenalty;

    formData.fullAttack ??= true;

    if (formData.d20?.length) rollData.d20 = formData.d20;
    const atkBonus = formData.attackBonus;
    if (atkBonus) {
      this.shared.attackBonus.push(atkBonus);
    }
    const dmgBonus = formData.damageBonus;
    if (dmgBonus) {
      this.shared.damageBonus.push(dmgBonus);
    }

    if (formData.rollMode) this.shared.rollMode = formData.rollMode;
    if (formData.skipAttacks) this.shared.skipAttacks = formData.skipAttacks;

    // Range Penalty, if any
    if (formData.rangePenalty && this.action.isRanged) {
      this.shared.attackBonus.push(`-${formData.rangePenalty}[${game.i18n.localize("PF1.Range.Penalty")}]`);
    }

    // Point-Blank Shot
    if (formData.pointBlankShot) {
      const label = game.i18n.localize("PF1.ChangeFlags.pointBlankShot");
      this.shared.attackBonus.push(`1[${label}]`);
      this.shared.damageBonus.push(`1[${label}]`);
      this.shared.pointBlankShot = true;
    }

    if (formData.flanking) {
      this.shared.attackBonus.push(`2[${game.i18n.localize("PF1.Flanking")}]`);
      this.shared.flanking = true;
    }

    if (formData.highGround) {
      this.shared.attackBonus.push(`1[${game.i18n.localize("PF1.HighGround")}]`);
      this.shared.highGround = true;
    }

    if (formData.charge) {
      this.shared.attackBonus.push(`2[${game.i18n.localize("PF1.Charge.one")}]`);
      this.shared.charge = true;
    }

    this.shared.fullAttack = formData.fullAttack;
    rollData.fullAttack = this.shared.fullAttack ? 1 : 0;

    // Many-shot
    if (this.shared.fullAttack && formData.manyshot) {
      this.shared.manyshot = true;
    }

    // Rapid Shot
    if (this.shared.fullAttack && formData.rapidShot) {
      this.shared.attackBonus.push(`-2[${game.i18n.localize("PF1.ChangeFlags.rapidShot")}]`);
      this.shared.rapidShot = true;
    }

    // Primary attack
    if (formData.primaryAttack != null)
      foundry.utils.setProperty(rollData, "action.naturalAttack.primary", formData.primaryAttack);

    // Use measure template
    if (formData.measureTemplate != null) this.shared.useMeasureTemplate = formData.measureTemplate;

    // Set held type
    const held = formData.held || this.action.held || this.item.held || "1h";
    rollData.action.held = held;

    // Set touch
    const touch = formData.touch ?? this.action.touch;
    this.shared.touch = touch;

    // Damage multiplier
    const abilityDamageMultOverride = formData.damageAbilityMultiplier;
    if (abilityDamageMultOverride != null) {
      rollData.action.ability.damageMult = abilityDamageMultOverride;
    }

    // Power Attack-likes
    const powerAttack = formData.powerAttack || formData.deadlyAim || formData.piranhaStrike || false;
    if (powerAttack) {
      const basePowerAttackBonus = rollData.action?.powerAttack?.damageBonus ?? 2;
      let powerAttackBonus = (1 + Math.floor(rollData.attributes.bab.total / 4)) * basePowerAttackBonus;

      let paLabel;
      let type;
      if (formData.powerAttack) {
        type = "powerAttack";
        paLabel = game.i18n.localize("PF1.ChangeFlags.powerAttack");
      } else if (formData.piranhaStrike) {
        type = "piranhaStrike";
        paLabel = game.i18n.localize("PF1.ChangeFlags.piranhaStrike");
      } else if (formData.deadlyAim) {
        type = "deadlyAim";
        paLabel = game.i18n.localize("PF1.ChangeFlags.deadlyAim");
      }

      // Get multiplier
      const paMult = this.action.getPowerAttackMult({
        type,
        primary: formData.primaryAttack,
        damageMult: formData.damageAbilityMultiplier,
        held: formData.held,
      });

      // Apply multiplier
      powerAttackBonus = Math.floor(powerAttackBonus * paMult);

      // Get penalty
      const powerAttackPenalty = -(1 + Math.floor(rollData.bab / 4));

      // Add bonuses
      rollData.powerAttackPenalty = powerAttackPenalty;
      this.shared.attackBonus.push(`${powerAttackPenalty}[${paLabel}]`);
      this.shared.powerAttack = true;
      rollData.powerAttackBonus = powerAttackBonus;
      rollData.powerAttackPenalty = powerAttackPenalty;
    } else {
      rollData.powerAttackBonus = 0;
      rollData.powerAttackPenalty = 0;
    }

    // Conditionals
    const { conditionals } = foundry.utils.expandObject(formData);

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
    if (rollData.item.subType === "natural" && rollData.action?.naturalAttack.primary === false) {
      const attackBonus =
        rollData.action.naturalAttack?.secondary?.attackBonus || pf1.config.naturalAttacks.secondary.penalty;
      let damageMult = rollData.action.naturalAttack?.secondary?.damageMult ?? 0.5;
      // Allow dialog override to work
      if (abilityDamageMultOverride) damageMult = abilityDamageMultOverride;
      this.shared.attackBonus.push(`(${attackBonus})[${game.i18n.localize("PF1.NaturalAttack.Secondary")}]`);
      rollData.action.ability.damageMult = damageMult;
    }

    // CL check enabled
    this.shared.casterLevelCheck = formData.clCheck;

    // Concentration enabled
    this.shared.concentrationCheck = formData.concentration;
  }

  /**
   * Generates attacks for an item's action.
   *
   * @param {boolean} [forceFullAttack=false] - Generate full attack data, e.g. as base data for an {@link ActionDialog}
   * @returns {AttackData[]} The generated default attacks.
   */
  generateAttacks(forceFullAttack = false) {
    const rollData = this.rollData;
    const action = this.action;

    // Use either natural fullAttack state, or force generation of all attacks via override
    const full = forceFullAttack || this.shared.fullAttack;

    /** @type {Array<AttackInstance>} */
    const allAttacks = this.action
      .getAttacks({ full, rollData, conditionals: false, bonuses: false, resolve: false })
      .map((atk) => new AttackInstance(atk.label, { bonuses: atk.bonuses }));

    // Set default ammo usage
    if (this.usesAmmo) {
      const ammoId = this.item.system.ammo?.default;
      const availableAmmo = this.getAmmo();
      const ammo = availableAmmo.find((a) => a.id === ammoId);
      if (ammo) {
        const quantity = ammo?.quantity || 0;
        const ammoCost = action.ammo.cost;
        const abundant = ammo?.abundant || false;
        for (const [aIndex, atk] of allAttacks.entries()) {
          if (abundant || quantity >= (aIndex + 1) * ammoCost) atk.ammo = ammo;
          else atk.ammo = null;
        }
      }
    }

    this.shared.attacks = allAttacks;

    return allAttacks;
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
   * @param {pf1.documents.ItemPF} item - Item to filter
   * @param {number} ammoCost - Ammo usage per attack
   * @returns {boolean} - Whether the provide ammo is valid.
   */
  _filterAmmo(item, ammoCost = 1) {
    if (item.inContainer) return false; // TODO (#3080): Allow access under certain circumstances
    if (item.type !== "ammo") return false;
    if (item.system.quantity < ammoCost) return false;

    const ammoType = item.subType;
    if (!ammoType) return true;

    return this.action.ammo.type === ammoType;
  }

  /**
   * Subtracts ammo for this attack, updating relevant items with new quantities.
   *
   * @param {number} [value=1] - How much ammo to subtract.
   * @returns {Promise} - Promise that resolves once ammo update is complete.
   */
  async subtractAmmo(value = 1) {
    if (!this.usesAmmo) return;

    const actor = this.actor;

    const ammoUsage = {};
    for (const atk of this.shared.attacks) {
      if (atk.ammo) {
        const item = actor.items.get(atk.ammo.id);
        if (!item) continue;
        // Don't remove abundant ammunition
        if (item.system.abundant) continue;

        ammoUsage[atk.ammo.id] ??= 0;
        ammoUsage[atk.ammo.id] += value;
      }
    }

    this.shared.ammoUsage = ammoUsage;

    if (!foundry.utils.isEmpty(ammoUsage)) {
      const itemUpdates = [];
      for (const [ammoId, usage] of Object.entries(ammoUsage)) {
        const quantity = this.actor.items.get(ammoId)?.system.quantity;
        const obj = {
          _id: ammoId,
          "system.quantity": quantity - usage,
        };

        itemUpdates.push(obj);
      }

      return this.actor.updateEmbeddedDocuments("Item", itemUpdates);
    }
  }

  /**
   * Update remaining ammo in {@link ChatAttack}s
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

      const ammo = actor.items.get(ammoId)?.system.quantity || 0;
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
        // Ignore modifiers with nonexisting formula or formulas that equal to zero
        if (modifier.formula.length === 0 || modifier.formula === "0") {
          console.warn("Ignored ineffective conditional modifier", { modifier, actionUse: this });
          continue;
        }

        // Adds a formula's result to rollData to allow referencing it.
        // Due to being its own roll, this will only correctly work for static formulae.
        const conditionalRoll = await RollPF.safeRoll(modifier.formula, rollData, undefined, undefined, {
          allowInteractive: false,
        });
        if (conditionalRoll.err) {
          ui.notifications.warn(
            game.i18n.format("PF1.Warning.ConditionalRoll", { number: modKey + 1, name: conditional.name })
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
      const uses = this.item.charges;
      if (isSpell) {
        if (this.item.system.spellbook?.spontaneous && !this.item.system.preparation?.value) {
          cost = Infinity;
        }
      }

      // Cancel usage on insufficient charges
      if (cost > uses) {
        // Only spells have variable max uses
        if (isSpell && this.item.maxCharges <= 0) {
          ui.notifications.warn("PF1.Error.InsufficientPreparation", { format: { name: this.item.name } });
        } else {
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
      /** @type {ChatAttack} */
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

  /**
   * Determines conditional parts used in a specific attack.
   *
   * @param {AttackInstance} atk - The attack used.
   * @param {number} [index=0] - The index of the attack, in order of enabled attacks.
   * @returns {ConditionalParts} The conditional parts used.
   */
  _getConditionalParts(atk, { index = 0 }) {
    const result = {};

    const conditionalTemplates = {
      "attack.normal": "attack.;id;.normal",
      "attack.crit": "attack.;id;.crit",
      "damage.normal": "damage.;id;.normal",
      "damage.crit": "damage.;id;.crit",
      "damage.nonCrit": "damage.;id;.nonCrit",
    };
    const addPart = (id) => {
      for (const [templateKey, templateStr] of Object.entries(conditionalTemplates)) {
        if (!result[templateKey]) result[templateKey] = [];

        const parsedStr = templateStr.replace(";id;", id);
        result[templateKey].push(...(this.shared.conditionalPartsCommon[parsedStr] ?? []));
      }
    };

    addPart(`attack_${index}`);
    addPart("allAttack");
    addPart("allDamage");

    if (atk.type === "rapid-shot") {
      addPart("rapidShotAttack");
      addPart("rapidShotDamage");
    } else if (atk.type === "haste-attack") {
      addPart("hasteAttack");
      addPart("hasteDamage");
    }

    return result;
  }

  /**
   * Adds ChatAttack entries to an attack's shared context.
   */
  async addAttacks() {
    const rollData = this.rollData;

    const attackCountOffset = this.shared.skipAttacks ?? 0;

    for (const [index, atk] of this.shared.attacks.entries()) {
      // Combine conditional modifiers for attack and damage
      const conditionalParts = this._getConditionalParts(atk, { index });

      rollData.attackCount = index + attackCountOffset;

      // Create attack object
      const attack = new ChatAttack(this.action, {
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
          if (this.shared.config.powerAttack) paLabel = game.i18n.localize("PF1.ChangeFlags.powerAttack");
          else if (this.shared.config.piranhaStrike) paLabel = game.i18n.localize("PF1.ChangeFlags.piranhaStrike");
          else if (this.shared.config.deadlyAim) paLabel = game.i18n.localize("PF1.ChangeFlags.deadlyAim");

          const powerAttackBonus = rollData.powerAttackBonus;
          const powerAttackCritBonus = powerAttackBonus * (rollData.action?.powerAttack?.critMultiplier ?? 1);
          nonCritParts.push(`${powerAttackBonus}[${paLabel}]`);
          critParts.push(`${powerAttackCritBonus}[${paLabel}]`);
        }

        // Add damage
        let flavor = null;
        if (atk.type === "manyshot") flavor = game.i18n.localize("PF1.ChangeFlags.manyshot");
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

    const attack = new ChatAttack(this.action, {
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
        ...((await actor?.getContextNotesParsed(`cmb.${this.action.maneuverType}`, { rollData })) ?? [])
      );
    }

    if (isAttack) {
      const hasCritConfirm = this.shared.attacks.some((atk) => !!atk.chatAttack?.hasCritConfirm);
      if (hasCritConfirm) notes.push(...((await actor?.getContextNotesParsed("critical", { rollData })) ?? []));
    }

    this.shared.templateData.footnotes = notes;
  }

  async addEmptyAttack() {
    const attack = new ChatAttack(this.action, {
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
   * Prompts the user for areas, based on the attack's measure templates.
   *
   * @returns {Promise<boolean>} True if the placement process was skipped or successful, false if cancelled.
   */
  async promptMeasureTemplates() {
    // Create templates
    this.shared.templates = [];
    Object.defineProperty(this.shared, "template", {
      get() {
        foundry.utils.logCompatibilityWarning(
          "shared.template has been deprecated and will be removed in a future version. Use shared.templates instead.",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          }
        );

        return this.templates[0] || null;
      },
      set(value) {
        foundry.utils.logCompatibilityWarning(
          "shared.template has been deprecated and will be removed in a future version. Use shared.templates instead.",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          }
        );

        this.templates[0] = value;
      },
    });

    if (!this.shared.useMeasureTemplate || !canvas.scene) return true;

    const templatesToPlace = this.shared.templateCount;
    if (templatesToPlace <= 0) {
      ui.notifications.warn("PF1.Application.ActionUse.TemplatePlacementCountIsZeroOrNegative", { localize: true });
      return false;
    }

    const openAppsV1 = Object.values(ui.windows).filter((app) => app.popOut && !app._minimized);
    const openAppsV2 = [...foundry.applications.instances.values()].filter(
      (app) => app.hasFrame && app.rendered && !app.minimized
    );
    for (const app of openAppsV1) app.minimize();
    for (const app of openAppsV2) app.minimize();

    let progressMessage;
    if (templatesToPlace > 1) {
      // Display progress message if we're placing more than one template
      progressMessage = ui.notifications.info("", { progress: true, console: false });
    }

    let shiftHeld = false;
    const shiftClickTracker = (event) => {
      shiftHeld = event.shiftKey;
    };
    canvas.stage.on("click", shiftClickTracker);
    const endProcess = () => {
      // Clean up after template placement has been completed or cancelled
      canvas.stage.off("click", shiftClickTracker);
      if (progressMessage) progressMessage.remove();
      for (const app of openAppsV1) app.maximize();
      for (const app of openAppsV2) app.maximize();
    };

    let isSuccess = true;

    while (this.shared.templates.length < templatesToPlace) {
      progressMessage?.update({
        message: "PF1.Application.ActionUse.PlacingTemplateXOfY",
        format: {
          current: this.shared.templates.length + 1,
          total: templatesToPlace,
        },
        pct: this.shared.templates.length / templatesToPlace,
      });

      const measureResult = await this.promptMeasureTemplate();

      if (!measureResult) {
        // Measure has been cancelled with right click. Undo last placed template,
        // and cancel action if no templates are left, otherwise prompt again.
        const prevTemplate = this.shared.templates.pop();
        if (!prevTemplate) {
          ui.notifications.warn("PF1.Application.ActionUse.TemplatePlacementAborted", { localize: true });
          isSuccess = false;
          break;
        }

        prevTemplate.delete();
        continue;
      }

      if (shiftHeld) {
        // Template has been placed with Shift+Click, end placement.
        break;
      }

      // Template has been placed without Shift+Click, add it to the list.
      this.shared.templates.push(await measureResult.place());
    }

    endProcess();
    return isSuccess;
  }

  /**
   * Prompts the user for an area, based on the attack's measure template.
   *
   * @returns {Promise<MeasureTemplateResult | false | null>} Whether an area was selected, false if template placement is skipped, null if cancelled.
   */
  async promptMeasureTemplate() {
    const mt = this.action.measureTemplate;

    // Determine size
    let dist = RollPF.safeRollSync(mt.size, this.rollData).total;
    // Apply system of units conversion
    dist = pf1.utils.convertDistance(dist)[0];

    // Abort template placement when it exceeds scene size
    const { distancePixels, width, height } = canvas.scene.dimensions;
    const maxDist = Math.max(width / distancePixels, height / distancePixels);
    if (dist > maxDist) {
      // TODO: Print notification about template placement skipping due to excessive size
      console.debug("PF1 | Action-Use | Template size exceeds maximum size", { distance: dist, maximum: maxDist });
      return false;
    }

    // Create data object
    const templateData = {
      type: mt.type,
      color: mt.color,
      texture: mt.texture,
      distance: dist,
      flags: {
        pf1: {
          origin: {
            uuid: this.action.uuid,
          },
          targeting: {
            enabled: this.shared.useTargets,
            disposition: this.shared.targetDisposition,
          },
        },
      },
    };

    const template = pf1.canvas.AbilityTemplate.fromData(templateData, { action: this.action });
    return await template.drawPreview(this.shared.event).catch(() => null);
  }

  /**
   * Dice So Nice (DSN) integration.
   *
   * @internal
   * @category Module Integration
   */
  async handleDiceSoNice() {
    if (!game.settings.get("pf1", "integration").diceSoNice) return;
    if (!game.dice3d?.isEnabled()) return;

    // Define fake chat message for DSN common visibility options for whole attack
    const messageData = {};
    ChatMessage.implementation.applyRollMode(messageData, this.shared.rollMode);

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
    } catch (e) {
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
      style: CONST.CHAT_MESSAGE_STYLES.OTHER,
      rollMode: this.shared.rollMode,
    });

    templateData.attacks = this.shared.chatAttacks.map((o) => o.finalize());

    const actor = this.actor,
      token = this.token ?? actor?.token;

    // Set chat data
    foundry.utils.mergeObject(this.shared.messageData, {
      type: "action",
      speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
      rollMode: this.shared.rollMode,
      system: {},
    });

    const { messageData } = this.shared;

    // Set attack sound
    if (this.action.soundEffect) messageData.sound = this.action.soundEffect;
    // Set dice sound if neither attack sound nor Dice so Nice are available
    else if (!game.settings.get("pf1", "integration").diceSoNice || !game.dice3d?.isEnabled())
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
          header: game.i18n.localize("PF1.Card.Combat.Header"),
          value: formatTextNotes(combatProps),
          css: "combat-properties",
        });
      }
    }

    // Add CL notes
    if (this.item.type === "spell" && actor) {
      const clNotes = await actor.getContextNotesParsed(`spell.cl.${this.item.system._source.spellbook}`, { rollData });

      if (clNotes.length) {
        properties.push({
          header: game.i18n.localize("PF1.CLNotes"),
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
            header: game.i18n.format("PF1.DCSchoolNotes", { school: pf1.config.spellSchools[school] }),
            css: "dc-notes",
            value: dcSchoolNotes,
          });
        }
        // Add CL School notes
        const clSchoolNotes = await actor.getContextNotesParsed(`cl.school.${school}`, { rollData });
        if (clSchoolNotes.length) {
          properties.push({
            header: game.i18n.format("PF1.CLSchoolNotes", { school: pf1.config.spellSchools[school] }),
            css: "cl-notes",
            value: clSchoolNotes,
          });
        }
      }
    }

    // Parse template data
    const identified = Boolean(this.shared.rollData.item?.identified ?? true);
    const name = identified ? `${this.item.name} (${this.action.name})` : this.item.getName(true);
    Object.assign(templateData, {
      tokenUuid: token?.uuid,
      actionId: this.action?.id,
      extraText,
      identified,
      name,
      description: identified ? itemChatData.identifiedDescription : itemChatData.unidentifiedDescription,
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
        label: game.i18n.format("PF1.Chat.Buttons.Save", {
          type: pf1.config.savingThrows[this.shared.save]?.label,
          dc: this.shared.saveDC.toString(),
        }),
        gmSensitiveLabel: game.i18n.format("PF1.Chat.Buttons.SaveMasked", {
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
        templateData.rangeLabel += ` (${game.i18n.format("PF1.Range.Format", { distance: maxRange, units })})`;
        templateData.rangeLabel = game.i18n.format("PF1.RangeNote", {
          distance: templateData.rangeLabel,
          units: "", // HACK
        });
      } else {
        templateData.rangeLabel = game.i18n.format("PF1.RangeNote", { distance: maxRange, units });
      }
    }

    // Add spell info
    if (this.item.type === "spell" && actor) {
      // Spell failure
      if (this.item.system.components.somatic) {
        /** @type {pf1.models.actor.components.SpellbookModel} */
        const spellbook = this.item.system.spellbook;
        if (spellbook?.asf?.enabled && spellbook?.asf?.total > 0) {
          const roll = await RollPF.safeRoll("1d100");
          templateData.spellFailureRate = actor.spellFailure;
          templateData.spellFailure = roll.total;
          templateData.spellFailureRoll = roll;
          templateData.spellFailureSuccess = roll.total > spellbook.asf.total;
        }
      }
      // Caster Level Check
      templateData.casterLevelCheck = this.shared.casterLevelCheck;
      // Concentration check
      templateData.concentrationCheck = this.shared.concentrationCheck;
    }

    // Generate metadata
    const metadata = this.generateChatMetadata();

    // Get target info
    if (!game.settings.get("pf1", "disableAttackCardTargets")) {
      templateData.targets =
        this.shared.targets?.map((t) => ({
          img: t.document.texture.src,
          actor: t.actor,
          token: t.document,
          uuid: t.document.uuid,
        })) || [];
    }

    // TODO: Do not store these things in the message itself.
    if (!identified) {
      metadata.item.identified = identified;
      metadata.item.name = this.item._source.name || this.item.name;
      metadata.item.description = itemChatData.identifiedDescription;
      metadata.action.name = this.action.name;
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
      "systems/pf1/templates/chat/parts/item-notes.hbs",
      {
        notes,
        css,
        header: game.i18n.localize(title),
      }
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
    const properties = [];

    // Add actual cost
    const cost = this.shared.totalChargeCost;
    if (cost && !this.item.system.atWill) {
      if (this.item.type === "spell" && this.item.system.usesSpellPoints) {
        properties.push(`${game.i18n.localize("PF1.SpellPoints.Cost")}: ${cost}`);
      } else {
        properties.push(`${game.i18n.localize("PF1.Charge.Cost")}: ${cost}`);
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
    if (this.action.nonlethal) properties.push(game.i18n.localize("PF1.Nonlethal"));

    // Splash
    if (this.action.splash) properties.push(game.i18n.localize("PF1.Splash"));

    if (this.shared.touch) properties.push(game.i18n.localize("PF1.TouchAttackShort"));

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
        properties.push(game.i18n.localize(`PF1.Alignments.${alignment[0]}`));
      }
    }

    // Add info for Power Attack to melee, Deadly Aim to ranged attacks
    if (this.shared.powerAttack) {
      if (this.shared.config.powerAttack) properties.push(game.i18n.localize("PF1.ChangeFlags.powerAttack"));
      else if (this.shared.config.piranhaStrike) properties.push(game.i18n.localize("PF1.ChangeFlags.piranhaStrike"));
      else if (this.shared.config.deadlyAim) properties.push(game.i18n.localize("PF1.ChangeFlags.deadlyAim"));
    }

    // Add info for Point-Blank shot
    if (this.shared.pointBlankShot) {
      properties.push(game.i18n.localize("PF1.ChangeFlags.pointBlankShot"));
    }

    // Add info for Rapid Shot
    if (this.shared.rapidShot) properties.push(game.i18n.localize("PF1.ChangeFlags.rapidShot"));

    // Add info for Manyshot
    if (this.shared.manyshot) properties.push(game.i18n.localize("PF1.ChangeFlags.manyshot"));

    // Add Armor Check Penalty's application to attack rolls info
    if (this.item.hasAttack && this.shared.rollData.attributes?.acp?.attackPenalty > 0)
      properties.push(game.i18n.localize("PF1.ACP.Label"));

    // Add conditional names to tags
    for (const condId of this.shared.conditionals) {
      const cond = this.action.conditionals.get(condId);
      properties.push(cond.name || game.i18n.localize("PF1.Undefined"));
    }

    // Add Wound Thresholds info
    if (this.shared.rollData.attributes?.woundThresholds?.level > 0)
      properties.push(pf1.config.woundThresholdConditions[this.shared.rollData.attributes.woundThresholds.level]);

    return properties;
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
    properties.push(game.i18n.format("PF1.Card.Combat.Round", { round: game.combat.round }));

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
      templates: this.shared.templates.map((t) => t.uuid),
      rolls: {
        attacks: [],
      },
      targets: this.shared.targets?.map((t) => t.document.uuid) || [],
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
    for (let attackIndex = 0; attackIndex < this.shared.chatAttacks.length; attackIndex++) {
      const chatAttack = this.shared.chatAttacks[attackIndex];
      const attackRolls = { attack: null, damage: [], critConfirm: null, critDamage: [] };
      // Add attack roll
      if (chatAttack.attack) attackRolls.attack = chatAttack.attack.toJSON();
      // Add damage rolls
      if (chatAttack.damage.rolls.length) {
        for (let damageIndex = 0; damageIndex < chatAttack.damage.rolls.length; damageIndex++) {
          const damageRoll = chatAttack.damage.rolls[damageIndex];
          attackRolls.damage[damageIndex] = damageRoll.toJSON();
        }
      }
      // Add critical confirmation roll
      if (chatAttack.critConfirm) attackRolls.critConfirm = chatAttack.critConfirm.toJSON();
      // Add critical damage rolls
      if (chatAttack.critDamage.rolls.length) {
        for (let damageIndex = 0; damageIndex < chatAttack.critDamage.rolls.length; damageIndex++) {
          const damageRoll = chatAttack.critDamage.rolls[damageIndex];
          attackRolls.critDamage[damageIndex] = damageRoll.toJSON();
        }
      }

      // Record used ammo ID and quantity
      if (chatAttack.ammo?.id) {
        attackRolls.ammo = {
          id: chatAttack.ammo.id,
          quantity: this.action.ammo.cost,
          misfire: chatAttack.ammo.misfire ?? false,
        };
      }

      metadata.rolls.attacks[attackIndex] = attackRolls;
    }

    // Add miscellaneous metadata
    if (this.shared.saveDC) metadata.save = { dc: this.shared.saveDC, type: this.shared.save };
    if (this.item.type === "spell") metadata.spell = { cl: this.shared.rollData.cl, sl: this.shared.rollData.sl };

    return metadata;
  }

  /**
   * Executes the item's script calls.
   *
   * @param {"use" | "postUse"} [category="use"] Script call category
   */
  async executeScriptCalls(category = "use") {
    const shared = this.shared;

    const rv = await this.item._executeScriptCalls(category, {}, shared);

    if (category === "use") this.shared.scriptData = rv;
  }

  /**
   * Posts the attack's chat card.
   *
   * @returns {Promise<ChatMessage | pf1.components.ActionData>}
   */
  async postMessage() {
    if (Hooks.call("pf1PreDisplayActionUse", this) === false) return this.shared;

    // Return early if no chat message is to be provided
    if (!this.shared.chatMessage || this.shared.scriptData.hideChat) {
      return this.shared;
    }

    // Show chat message
    const enrichOptions = {
      rollData: this.shared.rollData,
      secrets: this.isOwner,
      relativeTo: this.actor,
    };

    const content = await foundry.applications.handlebars.renderTemplate(
      this.shared.chatTemplate,
      this.shared.templateData
    );

    const { messageData } = this.shared;

    messageData.content = await CONFIG.ux.TextEditor.enrichHTML(content, enrichOptions);

    // TODO: Enrich only on render
    // TODO: @Embed descriptions instead of copying
    const metadata = messageData.system;
    if (metadata.item?.description) {
      metadata.item.description = await CONFIG.ux.TextEditor.enrichHTML(metadata.item.description, enrichOptions);
    }
    if (metadata.action?.description) {
      metadata.action.description = await CONFIG.ux.TextEditor.enrichHTML(metadata.action.description, enrichOptions);
    }

    // Apply roll mode
    messageData.rollMode ??= game.settings.get("core", "rollMode");
    ChatMessage.implementation.applyRollMode(messageData, messageData.rollMode);

    const result = await ChatMessage.implementation.create(messageData);

    this.shared.message = result;

    return result;
  }

  /**
   * Collect valid targets.
   */
  async getTargets() {
    // Get targets from template, and if no template is present, from explicitly targeted tokens list

    /** @type {Set<Token>} */
    let targets = new Set();

    if (this.shared.templates.length) {
      for (const template of this.shared.templates) {
        const tokens = template.object.getTokensWithin();
        for (const token of tokens) {
          targets.add(token);
        }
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
   * @param {Set<TokenPF>} targets - List of targets to filter.
   * @returns {Set<TokenPF>} Filtered targets.
   */
  async _filterTargets(targets) {
    // Ignore defeated and secret tokens
    targets = targets.filter((t) => t.combatant?.isDefeated !== true);

    // Filter by disposition
    if (this.shared.targetDisposition) {
      targets = targets.filter((t) => t.document.disposition === this.shared.targetDisposition);
    }

    // Filter by target limit and prompt dialog if exceeded
    if (this.action.targets?.limit) {
      const limit = RollPF.safeRollSync(this.action.targets.limit, this.rollData).total;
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
          [CONST.TOKEN_DISPOSITIONS.NEUTRAL, CONST.TOKEN_DISPOSITIONS.SECRET]
        );

        // If the user cancels (return `null`) we don't modify the targets
        if (selectedTargets) {
          // `multiple: true` should always ensure an array is returned but just in case
          if (!Array.isArray(selectedTargets)) selectedTargets = [selectedTargets];
          targets = new Set(selectedTargets.map((t) => t.object).filter(Boolean));
        }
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
    parts.push(`${check}[${game.i18n.localize("PF1.Roll.Check.Label")}]`);

    // Locate used BAB (accounts for overrides)
    const babIdent = game.i18n.localize("PF1.BAB.Label");
    const bab = attack.terms.find((t) => t.flavor === babIdent)?.number ?? 0;
    parts.push(`${Math.floor(bab / 2)}[${game.i18n.localize("PF1.BAB.Half")}]`);

    return parts;
  }

  async prepareChargeCost() {
    const rollData = this.shared.rollData;

    // Determine charge cost
    const baseCostRoll = await this.action.getChargeCost({ rollData });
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
   * @param {object} [options] - Additional options
   * @param {boolean} [options.skipDialog=false] - Skip dialog
   * @returns {Promise<ActionUse | pf1.components.ActionData | void>}
   */
  async process({ skipDialog = false } = {}) {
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

    shared.templateCount = RollPF.safeRollSync(action.measureTemplate.count || "1", this.rollData).total;

    // let modules modify the ActionUse before attacks are rolled
    Hooks.callAll("pf1CreateActionUse", this);

    // Generate default attacks
    await this.generateAttacks(true);

    // Show attack dialog, if appropriate
    if (!skipDialog) {
      const form = await this.promptUse();
      // Stop if result is not an object (i.e. when closed is clicked on the dialog)
      if (!form) {
        console.debug('PF1 | Action "%s (%s)" use cancelled in attack prompt.', this.item.name, this.action.name);
        return;
      }

      // Merge result into existing prepared formData
      foundry.utils.mergeObject(this.shared.formData, form);
    }

    // Alter roll data
    await this.applyConfig();

    // Filter out attacks without ammo usage (out of ammo)
    if (action.ammo.type && action.ammo?.cost > 0) {
      shared.attacks = shared.attacks.filter((o) => o.hasAmmo || this.action.alwaysUsable);
      if (shared.attacks.length === 0) {
        ui.notifications.error(game.i18n.localize("PF1.AmmoUsage.Depleted"));
        return {
          error: pf1.const.ACTION_ERRORS.INSUFFICIENT_AMMO,
          get code() {
            return this.error;
          },
        };
      }
    }

    shared.skipAttacks ||= 0; // TODO: Move this to shared object initialization

    // Limit attacks to 1 if not full rounding
    if (!shared.fullAttack) {
      shared.attacks = shared.attacks.slice(shared.skipAttacks, shared.skipAttacks + 1);
    } else if (shared.skipAttacks > 0) {
      shared.attacks = shared.attacks.slice(shared.skipAttacks);

      // Remove the manyshot label if we've skipped the first attack
      if (shared.manyshot && !shared.attacks.some((atk) => atk.type === "manyshot")) {
        shared.manyshot = false;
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

      shared.attacks = shared.attacks.filter((o) => o.chargeCost !== null || this.action.alwaysUsable);
      if (shared.attacks.length === 0) {
        ui.notifications.error(game.i18n.localize("PF1.Charge.Depleted"));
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
          return this.code;
        },
      };

    // Prompt measure template
    const measureResult = await this.promptMeasureTemplates();
    if (!measureResult) {
      console.debug('PF1 | Action "%s (%s)" cancelled during template placement.', this.item.name, this.action.name);
      return; // Action was cancelled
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
    if (Hooks.call("pf1PreActionUse", this) === false) {
      await canvas.scene.deleteEmbeddedDocuments(
        "MeasuredTemplate",
        shared.templates.map((m) => m.id)
      );
      console.debug('PF1 | Action "%s (%s)" cancelled in pre-action use hook.', this.item.name, this.action.name);
      return;
    }

    // Call script calls
    await this.executeScriptCalls();
    if (shared.scriptData?.reject) {
      await canvas.scene.deleteEmbeddedDocuments(
        "MeasuredTemplate",
        shared.templates.map((m) => m.id)
      );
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
      for (const atk of shared.attacks) {
        totalCost += atk.chargeCost || 0;
      }
    }
    if (totalCost !== 0) {
      shared.totalChargeCost = totalCost;
      premessage_promises.push(this.item.addCharges(-totalCost));
    }

    if (action.isSelfCharged)
      premessage_promises.push(action.update({ "uses.self.value": action.uses.self.value - 1 }));

    await Promise.all(premessage_promises);

    // Update remaining ammo for chat message display
    this.updateAmmoUsage();

    // Retrieve message data
    await this.getMessageData();

    // Post message
    let result = Promise.resolve(null);
    if (shared.scriptData?.hideChat !== true) {
      result = this.postMessage();
    }

    // Deselect targets
    if (game.settings.get("pf1", "clearTargetsAfterAttack") && game.user.targets.size) {
      canvas.tokens?.setTargets([]);
    }

    // Wait for chat message to be created before continuing
    await result;

    // Call post-use script calls
    await this.executeScriptCalls("postUse");

    Hooks.callAll("pf1PostActionUse", this, this.shared.message ?? null);

    console.debug('PF1 | Action "%s (%s)" completed.', this.item.name, this.action.name);
    return this;
  }
}

/**
 * TODO: Remove this
 *
 * @internal
 */
export class AttackInstance {
  /** @type {string | null} */
  type;

  /** @type {string} */
  label;

  /** @type {Array<{value:string}>} */
  bonuses = [];

  /**
   * Active Bonus Formulas
   *
   * @returns {Array<{value:string}>}
   */
  get activeBonuses() {
    return this.bonuses.filter((b) => b.value !== null).map((b) => b.value);
  }

  /** @type {boolean} */
  abstract;

  /** @type {AttackAmmo | null} */
  ammo = null;

  /** @type {number} */
  chargeCost = null;

  /** @type {ChatAttack} */
  chatAttack = null;

  /** @type {boolean} */
  get hasAmmo() {
    return !!this.ammo;
  }

  constructor(label, { bonuses = [], ammo = null, abstract = false, type = null } = {}) {
    this.label = label;

    this.bonuses = bonuses;

    this.ammo = ammo;
    this.abstract = abstract ?? false;
    this.type = type;

    this._resolveBonuses();
  }

  /**
   * @experimental
   * @internal
   */
  _resolveBonuses() {
    // TODO: Don't merge here yet so later evaluation can do it instead

    for (const bonus of this.bonuses) {
      bonus.result = this._resolveBonus(bonus.formula);
      // Non-zero
      if (bonus.result) {
        bonus.value = pf1.utils.formula.combineFlavor(`${bonus.result}`, bonus.flavor);
      }
      // False (non-deterministic)
      else if (bonus.result === false) {
        bonus.value = pf1.utils.formula.combineFlavor(bonus.formula, bonus.flavor);
      }
      // Zero
      else {
        bonus.value = null;
      }
    }
  }

  /**
   * @experimental
   * @internal
   * @param {string} formula
   * @returns {boolean | number} - Number if deterministic, false otherwise
   */
  _resolveBonus(formula) {
    // Ignore formulas with variables
    const baseFormula = pf1.utils.formula.unflair(formula);
    if (baseFormula.includes("@")) return false;

    const roll = Roll.create(formula);

    // Ignore bonuses with dice
    if (!roll.isDeterministic) return false;

    // Drop anything that resolves to zero
    return roll.evaluateSync().total;
  }

  /**
   * @deprecated
   * @category Deprecated
   * @type {string}
   */
  get attackBonus() {
    foundry.utils.logCompatibilityWarning(
      "AttackInstance#attackBonus is deprecated in favor of AttackInstance#bonuses and AttackInstance#activeBonuses",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    // Attempt to return what old code expected
    if (this.bonuses.length === 0) return "";
    if (this.bonuses.length > 1) return `(${this.activeBonuses.join(" + ")})`;
    return this.activeBonuses.at(-1);
  }

  /* ----- DEPRECATED ----- */

  /**
   * @deprecated
   * @category Deprecated
   * @returns {typeof this.shared.formData}
   */
  get formData() {
    foundry.utils.logCompatibilityWarning("ActionUse#formData is deprecated in favor of ActionUse#shared.formData", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.shared.formData;
  }
}
