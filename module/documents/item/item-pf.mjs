import { ItemBasePF } from "@item/item-base.mjs";
import { getHighestChanges } from "@documents/actor/utils/apply-changes.mjs";
import { RollPF } from "@dice/roll.mjs";
import { ActionUse } from "@actionUse/action-use.mjs";

/**
 * Override and extend the basic :class:`Item` implementation
 *
 * @hideconstructor
 */
export class ItemPF extends ItemBasePF {
  /**
   * Configure item before data preparation.
   *
   * @override
   * @hidden
   * @param {object} options - Data model options
   */
  _configure(options = {}) {
    super._configure(options);

    /**
     * An object containing links to other items.
     *
     * @type {Record<string, ItemPF>}
     */
    this.links = Object.create(null);
    Object.defineProperty(this.links, "charges", {
      get: () => {
        const sourceId = this.system.uses?.source;
        if (!sourceId?.length) return null;
        if (!this.actor) return null;

        return this.actor.system.resources?.[sourceId]?.item;
      },
    });

    /** @type {Collection<pf1.components.Action>} */
    this.actions = new Collection();

    /** @type {Collection<pf1.components.ItemScriptCall>} */
    this.scriptCalls = new Collection();

    /** @type {Collection<pf1.components.ItemChange>} */
    this.changes = new Collection();
  }

  /**
   * A static object holding system-specific metadata applicable to all instances of this Document class.
   *
   * @internal
   */
  static system = Object.freeze({
    /**
     * Whether this item is a physical one, possessing properties like quantity or weight.
     *
     * @type {boolean}
     */
    isPhysical: false,
    /**
     * Whether this item receives an identifier.
     */
    hasIdentifier: true,
    /**
     * Whether this item has changes and change flags.
     */
    hasChanges: true,
    /**
     * Whether this item has actions.
     */
    hasActions: true,
    /**
     * Subtype name should be used as default name.
     */
    subtypeName: false,
  });

  /**
   * @override
   * @hidden
   */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);

    // Handle Size Change no longer affecting actor
    // TODO: Move this to actor so it's done only once
    if (this.actor && this.adjustsSize) {
      this.actor._updateTokenSize();
    }
  }

  /**
   * @override
   * @hidden
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    for (const act of this.actions) {
      act._onDelete();
    }

    const actor = this.actor;
    if (!actor) return;

    // Remove special charge sharing links that don't clear on their own
    const links = this.getLinkedItemsSync("charges");
    if (links.length > 0) {
      for (const link of links) {
        if (link.links.charges) {
          delete link.links.charges;
          link.reset();
        }
      }
    }

    // Handle Size Change no longer affecting actor
    // TODO: Move this to actor so it's done only once
    if (this.adjustsSize) {
      this.actor?._updateTokenSize();
    }
  }

  /**
   * Whether the item is tangible physical object in reality.
   *
   * @deprecated
   * @type {boolean}
   */
  static get isPhysical() {
    foundry.utils.logCompatibilityWarning("ItemPF.isPhysical is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.system.isPhysical;
  }

  /**
   * Whether or not this is a physical item.
   *
   * This queries `system.isPhysical` for actual truth.
   */
  get isPhysical() {
    return this.system.isPhysical ?? false;
  }

  /**
   * @deprecated
   * @type {boolean}
   */
  static get hasChanges() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasChanges is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.hasChanges;
  }

  /**
   * @deprecated
   * @type {boolean}
   */
  get hasChanges() {
    foundry.utils.logCompatibilityWarning("ItemPF#hasChanges is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.constructor.hasChanges;
  }

  /**
   * @deprecated
   */
  static get hasActions() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasActions is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.system.hasChanges;
  }

  /**
   * {@inheritDoc ItemPF.hasActions:getter}
   *
   * @deprecated
   */
  get hasActions() {
    foundry.utils.logCompatibilityWarning("ItemPF.hasActions is deprecated with no replacement", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.constructor.hasActions;
  }

  /**
   * The item's subtype, or `null` if the item has no subtype
   *
   * @type {ItemSubtypes | null}
   */
  get subType() {
    return this.system.subType ?? null;
  }

  /**
   * Base material
   *
   * @type {string|null}
   */
  get baseMaterial() {
    return this.system.baseMaterial || null;
  }

  /**
   * The item's actual material.
   *
   * @type {string|null}
   */
  get normalMaterial() {
    return this.system.normalMaterial || null;
  }

  /**
   * The item's material addons.
   *
   * @type {Set<string>}
   */
  get addonMaterial() {
    return this.system.addonMaterial ?? new Set();
  }

  /**
   * The item's alignment attributes, or `null` if the item has no alignment attributes
   *
   * @type {string|null}
   */
  get alignments() {
    return this.system.alignments ?? null;
  }

  /** @type {pf1.components.Action|undefined} */
  get defaultAction() {
    const actions = [...this.actions].sort((a, b) => a.sort - b.sort);
    return actions[0];
  }

  /**
   * Returns `true` if any of this item's actions have an attack, see {@link Action#hasAttack}.
   *
   * @type {boolean}
   */
  get hasAttack() {
    return this.actions?.some((o) => o.hasAttack) ?? false;
  }

  /**
   * Returns `true` if any of this item's actions have a damage roll, see {@link Action#hasDamage}.
   *
   * @type {boolean}
   */
  get hasDamage() {
    return this.actions?.some((o) => o.hasDamage) ?? false;
  }

  /* --- Item Properties --- */

  /**
   * @deprecated
   * @abstract
   * @param {boolean} [weapon=true] - Get proficiency as a weapon. Armor otherwise.
   * @returns {boolean} - Whether or not the owner of the item is proficient.
   * @throws {Error} - If item type does not support proficiency.
   * @since PF1 v10
   */
  getProficiency(weapon = true) {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#getProficiency() is deprecated in favor of ActionItemModel#getProficiency()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    if (typeof this.system.getProficiency === "function") {
      return this.system.getProficiency(weapon);
    } else {
      throw new TypeError(`Item type ${this.type} has no concept of proficiency`);
    }
  }

  /**
   * Is the owning actor proficiency at using this as weapon.
   *
   * @deprecated
   * @abstract
   * @type {boolean}
   * @since PF1 v10
   */
  get isProficient() {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#isProficient is deprecated in favor of ActionItemModel#isProficient",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.isProficient ?? true;
  }

  /** @type {boolean} */
  get hasAction() {
    return this.actions?.size > 0;
  }

  /** @type {boolean} */
  get isSingleUse() {
    return this.system.isSingleUse;
  }

  /** @type {boolean} */
  get isCharged() {
    return this.system.isCharged;
  }

  /**
   * Finite charges
   *
   * @type {boolean}
   */
  get hasFiniteCharges() {
    return this.system.hasFiniteCharges;
  }

  /**
   * Remaining charges
   *
   * @type {number}
   */
  get charges() {
    return this.system.charges;
  }

  /**
   * Consumes or adds charges by default.
   *
   * @type {boolean}
   */
  get autoDeductCharges() {
    return this.getDefaultChargeCost() !== 0;
  }

  /**
   * Get default charge cost for all actions.
   *
   * @deprecated
   * @param {object} [options] Additional options
   * @param {object} [options.rollData] Roll data instance
   * @returns {number} Number for default cost.
   */
  getDefaultChargeCost(options) {
    return this.system.getDefaultChargeCost?.(options) || 0;
  }

  /**
   * Default charge formula.
   *
   * @deprecated
   * @returns {string} Charge formula
   */
  getDefaultChargeFormula() {
    return this.system.getDefaultChargeFormula?.() || "0";
  }

  /**
   * Maximum possible charges this item can have.
   *
   * @deprecated
   * @remarks
   * - Can return zero. Usually signifying something has reduced the potential uses below usability.
   * - Can return infinity, signifying lack of limits.
   * @type {number}
   */
  get maxCharges() {
    return this.system.maxCharges;
  }

  /**
   * @type {number}
   */
  get alignmentChangePriority() {
    return 1_000;
  }

  /**
   * @type {object|null}
   */
  get alignmentChange() {
    return this.system.alignmentChange
      ? Object.assign(pf1.utils.deepClone(this.system.alignmentChange), {
          priority: this.alignmentChangePriority || 0,
        })
      : null;
  }

  /**
   * Recharges item's uses, if any.
   *
   * @deprecated
   * @param {object} options - Options
   * @param {"round"|"minute"|"hour"|"day"|"week"|"combat"|"any"} [options.period="day"] Recharge period. Use "any" to ignore item's configuration.
   * @param {boolean} [options.exact=false] - Use exact time period. Otherwise "week" for example will also recharge items with "day" period.
   * @param {number} [options.value] - Recharge to specific value, respecting maximum and minimum bounds.
   * @param {boolean} [options.maximize=false] - Recharge to full regardless of recharge formula.
   * @param {boolean} [options.commit=true] - Commit update directly. If false, returns the update data instead.
   * @param {object} [options.rollData] - Roll data instance to use for formulas.
   * @param {object} [options.context] - Update context
   * @returns {Promise<this|object|undefined>} - Promise for the update, update data object, or undefined (no update needed).
   */
  async recharge(options) {
    return this.system.recharge?.(options);
  }

  /**
   * Aura strength as number from 0 to 4.
   *
   * @see {@link pf1.config.auraStrengths}
   *
   * @type {number}
   */
  get auraStrength() {
    const cl = this.system.effectiveCL ?? 0;
    if (cl < 1) {
      return 0;
    } else if (cl < 6) {
      return 1;
    } else if (cl < 12) {
      return 2;
    } else if (cl < 21) {
      return 3;
    }
    return 4;
  }

  /**
   * HACK: Exists only to handle containers.
   *
   * @hidden
   */
  get uuid() {
    if (this.parentItem) return this.parentItem.uuid + `.Item.${this.id}`;
    return super.uuid;
  }

  get fullDescription() {
    return this.system.description.value;
  }

  /**
   * Get full description.
   *
   * @abstract
   * @param {object} options - Item type dependant options for rendering the description.
   * @param {boolean} [options.chatcard=false] - Instruct template to render chat card in mind.
   * @param {object} [options.data={}] - Template data for rendering
   * @param {object} [options.rollData] - Roll data for transforming description
   * @param {boolean} [options.header] - Include header if such exists.
   * @param {boolean} [options.body] - Include main description body if such exists.
   * @param {boolean} [options.identified] - Enforce identified description retrieval
   * @param options.actionId
   * @param {boolean} [options.isolated] - Passed to {@link getDescriptionData}
   * @returns {Promise<string>} - Full description.
   */
  async getDescription({
    chatcard = false,
    data = {},
    actionId,
    rollData,
    header = true,
    body = true,
    isolated = false,
    identified = false,
  } = {}) {
    if (body) {
      if (identified) return this._source.system.description?.value;
      return this.system.description?.value;
    }
    return "";
  }

  /**
   * Description Data
   *
   * Required to be async due to spell associated class map building.
   *
   * @param {object} options - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @param {boolean} [options.isolated] - Include extra data to reflect it not being so easily available in context.
   * @param {string} [options.actionId] - ID of an action. Default action is used if undefined.
   * @returns {Promise<object>} - Description context data
   */
  async getDescriptionData(options = {}) {
    const context = {};

    const action = this.actions.get(options.actionId) ?? this.defaultAction;
    options.rollData ??= action?.getRollData() ?? this.getRollData();

    context.rollData = options.rollData;
    context.labels = this.getLabels(options);

    const fullInfo = game.user.isGM ? true : (this.system.identified ?? true);

    // Attack data, for attacks and weapons primarily
    if (!action) return context;

    context.action = {
      hasAttack: action.hasAttack,
      hasRange: action.hasRange,
      hasDamage: action.hasDamage,
      unit: undefined,
    };

    context.action.unit = pf1.settings.distance.metric
      ? pf1.config.measureUnitsShort.m
      : pf1.config.measureUnitsShort.ft;

    if (action.hasDamage) {
      const firstDamage = action.damage?.parts?.[0]?.formula;
      // Spoof sizeRoll() to work based on weapon size instead of actor size
      /** @type {keyof pf1.config.actorSizes} */
      const sizeKey = this.system.size || "med";
      context.action.size = pf1.config.actorSizes[sizeKey] || pf1.config.actorSizes.med;

      context.action.damage = pf1.utils.formula.simplify(firstDamage || "0", {
        ...options.rollData,
        size: pf1.utils.Size.getIndex(sizeKey),
      });

      const critMult = action?.ability?.critMult || 1;
      const critRange = action.critRange;
      if (critMult > 1 && critRange > 0) {
        if (critRange === 20) context.action.critical = `×${critMult}`;
        else context.action.critical = `${critRange}-20/×${critMult}`;
      }

      const damageTypes = fullInfo
        ? action.damage?.parts?.flatMap((part) => part.parsed.all.map((t) => t.name || t))
        : (action.damage?.parts?.[0].parsed.all.map((t) => t.name || t) ?? []);

      context.action.damageTypes = pf1.utils.i18n.join(damageTypes);
    }

    // Range
    if (action.hasRange) {
      const isMeleeOrReach = ["melee", "reach"].includes(action.range?.units);

      // HTML is generated here as otherwise it would not be able to be enriched thus
      // TODO: Use `@Distance` to format it on demand?

      if (isMeleeOrReach) context.action.range = '<span class="value">–</span>';
      else if (["ft"].includes(action.range?.units)) {
        const range = action.getRange({ single: true });
        if (range) {
          const distance = `<span class="value">${range}</span>`;
          const units = `<span class="unit">${context.action.unit}</span>`;
          context.action.range = game.i18n.format("PF1.RangeFormat", { distance, units });
        }
      }

      if (!isMeleeOrReach) {
        const minRange = action.getRange({ type: "min", rollData: options.rollData });
        if (minRange > 0) {
          const distance = `<span class="value">${minRange}</span>`;
          const units = `<span class="unit">${context.action.unit}</span>`;
          context.action.rangeMin = game.i18n.format("PF1.RangeMinFormat", { distance, units });
        }
      }
    }

    if (action.ammo.type && action.ammo.cost) {
      const ammo = this.system.ammo ?? {};
      const misfire = ammo.misfire || 0;
      const capacity = ammo.capacity || 0;
      context.action.ammo = {
        misfire: misfire > 1 ? `1–${misfire}` : misfire > 0 ? misfire : null,
        capacity: capacity > 0 ? capacity : "–",
        enabled: misfire > 0 || capacity > 0,
        radius: pf1.utils.convertDistance(ammo.explode || 0)[0],
        radiusUnit: pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
      };
    }

    return context;
  }

  /**
   * An active effect associated with this item.
   *
   * @remarks
   * - Most item types don't have associated effect.
   *
   * @abstract
   * @type {ActiveEffect|null}
   */
  get effect() {
    return null;
  }

  /**
   * An array containing all action types from this item's actions.
   *
   * @see {@link config.itemActionTypes}
   * @type {string[]}
   */
  get actionTypes() {
    const actionTypes = this.actions?.map((action) => action.actionType).filter(Boolean) ?? [];
    return [...new Set(actionTypes)];
  }

  /**
   * Generic charge addition (or subtraction) function that either adds charges
   * or quantity, based on item data.
   *
   * @param {number} value - The amount of charges to add.
   * @returns {Promise<this | void>} - Updated document or undefined if no update is possible.
   */
  async addCharges(value = 0) {
    if (value === 0) return;

    // Add link charges
    const link = this.links.charges;
    if (link) return link.addCharges(value);

    // Add own charges
    if (this.isSingleUse && this.isPhysical) {
      return this.update({ "system.quantity": (this.system.quantity || 0) + value });
    } else {
      return this.update({ "system.uses.value": (this.system.uses?.value || 0) + value });
    }
  }

  /**
   * Linked ammunition item if any.
   *
   * @type {Item|undefined}
   */
  get defaultAmmo() {
    return this.actor?.items.get(this.system.ammo?.default);
  }

  /* -------------------------------------------- */

  /**
   * Should the item show unidentified data
   *
   * @deprecated Use {@link pf1.models.item.PhysicalItemModel.showIdentified} instead.
   * @type {boolean}
   */
  get showUnidentifiedData() {
    foundry.utils.logCompatibilityWarning(
      "ItemPF#showUnidentifiedData is deprecated in favor of PhysicalItemModel#showIdentified",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.showIdentified !== true;
  }

  /* --- Data Preparation --- */

  /**
   * @override
   * @hidden
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Update changes
    if ("changes" in this.system.schema.fields) {
      this._prepareChanges();
    }

    this._prepareScriptCalls();

    // Prepare dependent data only if there's no actor or actor initialization has happened.
    if (!this.actor || this.actor._embeddedPrepared !== false) {
      this._prepareDependentData(true);
    }
  }

  /**
   * Prepare data potentially dependent on other items.
   *
   * This should be run at in Item.prepareDerivedData() if no actor is present,
   * or in actor's prepareDerivedData after document preparation is done.
   *
   * @param {boolean} final - Is this final call to this?
   */
  _prepareDependentData(final = false) {
    // Update maximum uses
    this._updateMaxUses();

    // Prepare DR/ER entries
    this._updateProtectionsAndWeaknesses();

    // Prepare actions only when item preparation is deemed finalized
    if (final) this._prepareActions();

    super._prepareDependentData(final);
  }

  /**
   * @override
   * @hidden
   */
  prepareBaseData() {
    super.prepareBaseData();

    if (this.inContainer) this.system.adjustContained?.();
  }

  /**
   * Updates protections and weaknesses with processed formulas.
   *
   * Called in {@link _prepareDependentData()}
   *
   * @protected
   * @internal
   */
  _updateProtectionsAndWeaknesses() {
    const traits = this.system;

    const traitsList = ["dr", "eres"];

    for (const traitKey of traitsList) {
      if (!traits[traitKey]) continue;

      const rollData = this.getRollData();
      traits[traitKey] = traits[traitKey].map((/** @type {ParsedResistanceEntry} */ e) => {
        if (!e.formula?.length) {
          e.amount = 0;
          return e;
        }

        const roll = RollPF.safeRollSync(
          e.formula,
          rollData,
          { formula: e.formula, item: this, entry: e },
          { suppressError: !this.isOwner }
        );
        e.amount = roll.total;

        return e;
      });
    }
  }

  /**
   * Returns labels for this item
   *
   * @param {object} [options={}] - Additional options
   * @param {string} [options.actionId] - ID of one of this item's actions to get labels for; defaults to first action
   * @param {object} [options.rollData] - Roll data to use.
   * @param {boolean} [options.isolated] - Is this isolated use? If true, more data is included.
   * @returns {Record<string, string>} This item's labels
   */
  getLabels({ actionId, rollData, isolated } = {}) {
    const action = actionId ? this.actions.get(actionId) : this.defaultAction;
    const labels = action?.getLabels({ rollData, isolated }) ?? {};
    labels.activation ||= pf1.config.abilityActivationTypes.passive; // Default passive if no action is present
    if (!action) labels.noAction = true;
    if (!action || action.activation.type === "passive") labels.isPassive = true;
    labels.hasEffect = Boolean(
      labels.range || labels.area || labels.target || labels.effect || labels.duration || labels.savingThrow
    );
    return labels;
  }

  /**
   * Prepare and update Changes collection.
   *
   * @internal
   */
  _prepareChanges() {
    const prior = this.changes;

    const changes = this.system.changes;
    if (!changes) return;

    /** @type {Collection<pf1.components.ItemChange>} */
    const collection = new Collection();

    for (const c of Object.values(changes)) {
      const id = c.id;

      /** @type {pf1.components.ItemChange} */
      let change = null;
      if (prior.has(id)) {
        change = prior.get(id);
        change.replaceSource({ ...c._source });
      } else {
        change = new pf1.components.ItemChange(c, { parent: this, strict: false });
      }
      collection.set(id, change);
    }

    this.changes = collection;
  }

  /**
   * Prepare actions
   *
   * @internal
   */
  _prepareActions() {
    const actions = this.system.actions;
    if (!actions) return;

    const prior = this.actions;

    /** @type {Collection<pf1.components.Action>} */
    const collection = new Collection();

    for (let [actionId, actionData] of Object.entries(actions)) {
      if (actionId !== actionData._id) {
        console.error(`Action ID "${actionId}" is not "${actionData._id}": ${this.uuid}`);
        continue;
      }

      // HACK: This may not be safe way to get the data
      if (actionData instanceof pf1.components.Action) actionData = actionData._source;

      /** @type {pf1.components.Action} */
      let action = null;
      if (prior && prior.has(actionData._id)) {
        action = prior.get(actionData._id);
        action.replaceSource(actionData);
      } else {
        action = new pf1.components.Action(actionData, { parent: this, strict: false });
      }
      collection.set(action.id, action);
    }

    this.actions = collection;

    for (const action of prior ?? []) {
      if (this.actions.get(action.id) !== action) {
        action._onDelete();
      }
    }
  }

  /**
   * Prepare `ItemPF.scriptCalls` collection.
   *
   * @internal
   */
  _prepareScriptCalls() {
    if (!this.scriptCalls) return;

    const prior = new Collection(this.scriptCalls.entries());

    this.scriptCalls.clear(); // TODO: Remove specific entries after the loop instead of full clear here

    const scriptCalls = this.system.scriptCalls;
    if (foundry.utils.isEmpty(scriptCalls)) return;

    for (const s of Object.values(scriptCalls)) {
      const sid = s._id;
      /** @type {pf1.components.ItemScriptCall} */
      let script = null;
      if (prior && prior.has(sid)) {
        script = prior.get(sid);
        const scriptData = { ...s };
        script.replaceSource(scriptData);
      } else {
        script = new pf1.components.ItemScriptCall(s, { parent: this });
      }
      this.scriptCalls.set(sid, script);
    }
  }

  /**
   * Executes all script calls on this item of a specified category.
   *
   * @param {string} category - The category of script calls to call.
   * @param {Record<string, *>} [extraParams={}] - A dictionary of extra parameters to pass as variables for use in the script.
   * @param {object} [shared={}] - Shared data object
   * @returns {Promise<object>} The shared object between calls which may have been given data.
   */
  async executeScriptCalls(category, extraParams = {}, shared = {}) {
    const categoryInfo = pf1.registry.scriptCalls.get(category);
    if (!categoryInfo) throw new Error(`Invalid script call category attempted execution: "${category}"`);

    /** @type {pf1.components.ItemScriptCall[]} */
    const scripts = (this.scriptCalls?.filter((o) => o.category === category) ?? []).sort(
      (a, b) => b.priority - a.priority
    );

    shared.category = category;

    try {
      for (const s of scripts) {
        await s.execute(shared, extraParams);
        if (categoryInfo.cancelable && shared.reject) {
          console.debug(
            `PF1 | Script call "${category}" execution for "${this.name} (${shared.action?.name})" canceled by script: "${s.name}"`
          );
          break;
        }
      }
    } catch (error) {
      console.error(`Script call execution failed\n`, error, this);
      // Rethrow to ensure everything cancels
      throw new Error("Error occurred while executing a script call", { cause: error });
    }

    return shared;
  }

  /**
   * @override
   * @hidden
   * @param {object} data - Update data
   * @param {object} context - Context
   * @returns {Promise<Item>} - Updated item
   */
  async update(data, context = {}) {
    // Avoid regular update flow for explicitly non-recursive update calls
    if (context.recursive === false) {
      if (this.inContainer) {
        this.rootItem.update(this._transformContainerUpdateData(data, { recursive: true }), context);
      } else {
        return super.update(data, context);
      }
    }

    data = foundry.utils.expandObject(data);

    const parentItem = this.parentItem;
    if (parentItem) {
      // Update parent item
      context.pf1 ??= {};
      context.pf1.containerItem = this.id;
      await parentItem.update(this._transformContainerUpdateData(data), context);
      return this;
    } else {
      return super.update(data, context);
    }
  }

  /**
   * Transform given data so it becomes valid update data within parent item.
   *
   * This can, for example, be used to generate batched update to the real item.
   *
   * @example
   * ```js
   * _transformContainerUpdateData({ name: "new name" })
   * // => { system: { items: { [itemID]: { name: "new name" } } } }
   * ```
   *
   * @internal
   * @param {object} data Update data
   * @param {object} [options] - Additional options
   * @param {boolean} [options.recursive=false] - Create data recursively, meant for the real item document.
   * @returns {object} - Transformed update data
   */
  _transformContainerUpdateData(data, { recursive = false } = {}) {
    const parentItem = this.parentItem;
    if (parentItem) {
      const baseUpdate = { system: { items: { [this.id]: data } } };
      if (recursive) return parentItem._transformContainerUpdateData(baseUpdate, { recursive });
      else return baseUpdate;
    }
    return data;
  }

  /**
   * Determine whether this item adjusts actor size
   *
   * @type {boolean}
   * @readonly
   * @private
   */
  get adjustsSize() {
    return this.changes.some((change) => change.target === "size") ?? false;
  }

  /**
   * Determine whether a given change set affects size
   *
   * @internal
   * @param {object} data - Item data
   * @returns {boolean} - Contains size targeting change
   */
  static _hasSizeUpdate(data) {
    const changes = data.system?.changes;
    if (!changes) return false;
    return Object.values(changes).some((change) => change?.target === "size");
  }

  /**
   * Determine whether this item adjusts senses
   *
   * @type {boolean}
   * @readonly
   * @private
   */
  get adjustsVision() {
    const flags = this.system.changeFlags;
    if (flags?.size && (flags.has("lowLightVision") || flags.has("seeInvisibility") || flags.has("seeInDarkness"))) {
      return true;
    }

    // Aquatic subtype grants tremorsense against swimming targets
    if (this.system.creatureSubtypes?.standard?.has("aquatic")) return true;

    return this.changes.some((change) => pf1.config.buffTargets[change.target]?.category === "senses") ?? false;
  }

  /**
   * Determine whether a given change set affect senses
   *
   * @internal
   * @param {object} updateData - An object containing changeFlags and changes to be inspected.
   * @returns {boolean} - Vision alteration detected
   */
  static _hasVisionUpdate(updateData) {
    if (
      updateData.system?.changeFlags?.includes("lowLightVision") ||
      updateData.system?.changeFlags?.includes("seeInvisibility") ||
      updateData.system?.changeFlags?.includes("seeInDarkness") ||
      updateData.system?.creatureSubtypes !== undefined // Possible "Aquatic" subtype tremorsense update
    ) {
      return true;
    }

    const changes = updateData.system?.changes;
    if (!changes) return false;

    return Object.values(changes).some(
      (change) => change && pf1.config.buffTargets[change.target]?.category === "senses"
    );
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    if (userId !== game.user.id) return;

    // Call 'toggle' script calls
    let state = null;
    if (this.type === "buff") state = changed.system?.active;
    else if (this.type === "feat" && changed.system?.disabled !== undefined)
      state = changed.system.disabled === true ? false : true;
    if (state != null) {
      const startTime = this.effect?.duration.startTime ?? game.time.worldTime;
      this.executeScriptCalls("toggle", { state, startTime });
    }

    if (this.actor) {
      // Handle Size Change
      // TODO: Move this to actor to handle it only once
      const activeChanged = this.system._activeStateChange?.(changed);
      const adjustsSize = this.adjustsSize;
      if (
        // Item contains a size change and active state was toggled
        (activeChanged !== undefined && adjustsSize) ||
        // Item contains a new or updated size change
        this.constructor._hasSizeUpdate(changed) ||
        // Item contained a size change that was removed
        (context.adjustedSize && !adjustsSize)
      ) {
        this.actor._updateTokenSize();
      }

      // Vision updates
      if (
        // Item contains a vision change and active state was toggled
        (changed?.system?.active !== undefined && this.adjustsVision) ||
        // Item contains a new or updated vision change
        this.constructor._hasVisionUpdate(changed) ||
        // Item contained a vision change that was removed
        (context.adjustedVision && !this.adjustsVision)
      ) {
        const initializeVision = true;
        const refreshLighting = this.system.changeFlags.has("lowLightVision");
        this.actor.updateVision(initializeVision, refreshLighting);
      }
    }
  }

  /**
   * Update max uses
   *
   * @internal
   */
  _updateMaxUses() {
    const uses = this.system.uses;
    if (!uses) return;

    const { per } = uses;

    // No charges? No charges!
    if (!per) return;

    // Do not evaluate inherited charges
    if (uses.source) return;

    const maxFormula = uses.maxFormula;
    if (per === "single") {
      uses.max = 1;
    } else if (maxFormula) {
      try {
        const isDeterministic = Roll.parse(maxFormula).every((t) => t.isDeterministic);
        if (isDeterministic) {
          const rollData = this.getRollData();
          const roll = RollPF.safeRollSync(
            maxFormula,
            rollData,
            { formula: maxFormula, item: this },
            { suppressError: !this.isOwner }
          );
          uses.max = roll.total;

          // Update any items inheriting our charges
          const linked = this.getLinkedItemsSync("charges");
          for (const item of linked) {
            item.system._updateInheritedCharges?.(this);
          }
        } else {
          const msg = game.i18n.format("PF1.Warning.NoDiceAllowedInFormula", {
            formula: maxFormula,
            context: game.i18n.localize("PF1.ChargePlural"),
          });
          ui.notifications.warn(msg, { console: false });
          console.warn(msg, this);
        }
      } catch (err) {
        console.error("Invalid max uses formula:", { formula: maxFormula, item: this }, err);
      }
    } else {
      uses.max = null;
    }
  }

  /**
   * Determines the starting data for an ActiveEffect based off this item.
   *
   * @param {object} options - Additional options
   * @param {object} options.rollData - Roll data
   * @returns {Promise<object>} - Active Effect creation data
   */

  async getRawEffectData({ rollData } = {}) {
    return {
      name: this.name,
      img: this.img,
      origin: this.getRelativeUUID(this.actor),
      duration: {
        startTime: game.time.worldTime,
      },
      disabled: !this.system.isActive,
    };
  }

  /**
   * Fetches all this item's script calls of a specified category
   *
   * @internal
   * @param {string} category - Category
   * @returns {pf1.components.ItemScriptCall[]} - Script calls within the category.
   */
  getScriptCalls(category) {
    return this.scriptCalls?.filter((s) => s.category === category) ?? [];
  }

  /* -------------------------------------------- */

  /**
   * Display the chat card for an Item as a message in chat
   *
   * @param {object} [messageData={}] - Optional data that will be merged into the message data.
   * @param {object} [options=[]] Additional options.
   * @param {TokenDocument} [options.token] Relevant token if any.
   * @returns {Promise<ChatMessage | void>} Chat message instance if one was created.
   */
  async displayCard(messageData = {}, { token } = {}) {
    const actor = this.actor;
    if (actor && !actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    // Basic template rendering data
    token ??= actor?.token;

    const action = this.defaultAction;
    const rollData = action?.getRollData() ?? this.getRollData();

    // HBS context for content
    const templateData = await this.getChatData({
      chatcard: true,
      rollData,
      extended: true,
      interactive: true,
      footer: false,
      header: false,
      body: false,
    });

    templateData.item = this;
    templateData.actor = this.actor;

    const enrichOptions = {
      rollData,
      secrets: this.isOwner,
      relativeTo: this.actor,
      embeds: false,
    };

    const identified = this.isIdentified;

    // If the item was unidentified, store data for GM info box containing identified info
    const system = {
      item: {
        identified,
        id: this.id,
      },
    };

    if (identified === false) {
      const name = this._source.name;
      templateData.name = name;
      system.item.name = name;
      // TODO: Remove storage of description? Use @Embed instead
      // It should not be relevant after the item is deleted and the description can be fetched from the item.
      system.item.description = await CONFIG.ux.TextEditor.enrichHTML(
        templateData.identifiedDescription,
        enrichOptions
      );
    } else {
      templateData.name = this.name;
    }

    // Add combat info
    if (game.combat) {
      system.combat = game.combat.id;

      const combatProps = [];
      // Add round info
      combatProps.push({ text: game.i18n.format("PF1.CombatInfo_Round", { round: game.combat.round }) });

      templateData.properties.push({
        header: game.i18n.localize("PF1.CombatInfo_Header"),
        value: combatProps,
        css: "combat-properties",
      });
    }

    // Basic chat message data
    const msgData = foundry.utils.mergeObject(
      {
        type: "item",
        system,
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
        speaker: ChatMessage.implementation.getSpeaker({ actor, token }),
        flags: {
          core: {
            canPopout: true,
          },
        },
      },
      messageData
    );

    const hookData = {
      template: `systems/pf1/templates/chat/items/item-card.hbs`,
      templateData,
      msgData,
      get chatData() {
        foundry.utils.logCompatibilityWarning("chatData is deprecated in pf1DisplayCard hook in favor of msgData", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        return this.msgData;
      },
      set chatData(v) {
        foundry.utils.logCompatibilityWarning("chatData is deprecated in pf1DisplayCard hook in favor of msgData", {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        this.msgData = v;
      },
    };

    const resume = Hooks.call("pf1DisplayCard", this, hookData);
    const template = hookData.template;
    if (resume === false) return;

    // Create the chat message
    const content = await foundry.applications.handlebars.renderTemplate(template, templateData);
    msgData.content = await CONFIG.ux.TextEditor.enrichHTML(content, enrichOptions);

    // Apply roll mode
    msgData.rollMode ??= game.settings.get("core", "rollMode");
    ChatMessage.implementation.applyRollMode(msgData, msgData.rollMode);

    return ChatMessage.implementation.create(msgData);
  }

  /* --- Chat Cards --- */

  /**
   * Generates {@link ChatData} for this item, either in a default configuration or for a specific action.
   *
   * @param {object} [options] - Options affecting how descriptions are enriched.
   *                                              `rollData`
   * @param {boolean} [options.chatcard=false] - Is this actually for chat card.
   * @param {boolean} [options.extended=false] - Include extended information that may not be useful in all circumstances.
   * @param {string} [options.actionId] - The ID of an action on this item to generate chat data for,
   *                                      defaults to {@link ItemPF.defaultAction}
   * @param {object} [options.rollData] - Defaults to {@link Action#getRollData}/{@link ItemPF#getRollData}.
   * @param {boolean} [options.interactive=false] - Was this from user interaction (allowing farther interactions)
   * @param {boolean} [options.body] - Include main description
   * @param {boolean} [options.header] - Include header if it exists
   * @param {boolean} [options.footer] - Include footer if it exists
   * @returns {Promise<ChatData>} The chat data for this item (+action)
   */
  async getChatData({
    chatcard = false,
    actionId = null,
    rollData,
    extended = false,
    interactive = false,
    body = true,
    header = true,
    footer = true,
  } = {}) {
    const action = actionId ? this.actions.get(actionId) : this.defaultAction;

    rollData ??= action ? action.getRollData() : this.getRollData();
    const actionData = rollData.action ?? action ?? {};

    const labels = this.getLabels({ actionId, rollData });

    const generalProps = [];

    /** @type {ChatData} */
    const context = {
      properties: [
        {
          id: "common",
          header: game.i18n.localize("PF1.InfoShort"),
          value: generalProps,
          css: "common-notes",
        },
      ],
      action,
      item: this,
      rollData,
      labels,
    };

    const descriptionOptions = {
      chatcard,
      rollData,
      header: false,
      footer: false,
      body: false,
      isolated: extended,
      identified: true,
    };

    context.summaryOnly = chatcard === true && this.system.config?.chatSummary === true && extended !== true;
    // TODO: Enrich?
    context.summary = this.system.description?.summary;

    // Normal description
    if (!context.summaryOnly) {
      // Rich text descriptions
      if (body) {
        context.identifiedDescription = await this.getDescription({
          ...descriptionOptions,
          rollData,
          body: true,
          header: false,
          footer: false,
        });
        context.unidentifiedDescription = this.system.description.unidentified;
      }

      if (header) {
        context.headerDescription = await this.getDescription({
          ...descriptionOptions,
          rollData,
          header: true,
          body: false,
        });
      }
      if (footer) {
        context.footerDescription = await this.getDescription({
          ...descriptionOptions,
          rollData,
          footer: true,
          body: false,
        });
      }
    }

    context.isIdentified = this.system.identified ?? true;
    context.showIdentified = this.system.showIdentified !== false;
    context.description = context.showIdentified ? context.identifiedDescription : context.unidentifiedDescription;
    context.actionDescription = actionData.description;

    // General equipment properties

    if (chatcard !== true) {
      if (labels.subType && labels.childTypeDistinct !== true) generalProps.push({ text: labels.subType });
      if (labels.childType) generalProps.push({ text: labels.childType });
    }

    if (this.system.showIdentified !== false) {
      if (labels.activation) generalProps.push({ text: labels.activation });

      // Range
      if (action?.hasRange && !pf1.const.indefiniteRanges.has(actionData.range?.units)) {
        const range = action.getRange({ type: "max", rollData }),
          units = actionData.range.units === "mi" ? "mi" : "ft";

        if (range > 0) {
          const distanceValues = pf1.utils.convertDistance(range, units);
          // TODO: Display range increment and max range instead of just the latter when max increment is higher than 1
          const rangeLabel = game.i18n.format("PF1.MaxRangeNote", { distance: range, units: distanceValues[1] });
          generalProps.push({ text: rangeLabel });
        }
      }

      // Add Difficulty Class (DC) label
      if (labels.save) {
        generalProps.push({ text: labels.save });
        const saveDesc = actionData.save?.description;
        if (saveDesc) generalProps.push({ text: saveDesc });
      }

      // Duration
      if (actionData?.duration) {
        let duration;
        if (actionData.duration.units === "spec") {
          duration = actionData.duration.value;
        } else if (!pf1.const.indefiniteDurations.has(actionData.duration.units)) {
          const roll = await RollPF.safeRoll(actionData.duration.value || "0", rollData, undefined, undefined, {
            allowInteractive: interactive,
          });
          const value = roll.total;
          duration = [value, pf1.config.timePeriods[actionData.duration.units]].filterJoin(" ");
        }
        if (duration) generalProps.push({ text: duration });
      }

      // Enhancement Bonus
      const enhBonus = actionData.enh?.value ?? rollData.item.enh ?? 0;
      if (enhBonus > 0) {
        generalProps.push({ text: game.i18n.format("PF1.EnhancementInline", { bonus: enhBonus }) });
      }
    }

    const usesPer = this.system.uses?.per;
    if (usesPer && this.system.showIdentified !== false) {
      const isSingleUse = usesPer === "single";

      // No charges for single-use physical items, but quantity instead
      if (isSingleUse && this.isPhysical) {
        generalProps.push({ text: `${game.i18n.localize("PF1.Quantity")}: ${this.system.quantity}` });
      } else if (this.isCharged) {
        const charges = this.charges;
        if (Number.isFinite(charges)) {
          const max = this.maxCharges;
          // Finite max charges
          if (Number.isFinite(max) && !isSingleUse) {
            generalProps.push({ text: `${game.i18n.localize("PF1.ChargePlural")}: ${charges}/${max}` });
          }
          // Infinite max charges
          else {
            generalProps.push({ text: `${game.i18n.localize("PF1.ChargePlural")}: ${charges}` });
          }
        }
      }
    }

    const harmless = actionData.save?.harmless;
    if (harmless) generalProps.push({ text: game.i18n.localize("PF1.Harmless") });

    if (this.system.isBroken) generalProps.push({ text: game.i18n.localize("PF1.Broken") });

    return context;
  }

  /* --- Item Rolls - Attack, Damage, Saves, Checks --- */

  /**
   * Use an attack, using {@link SharedActionData}
   *
   * @see {@link SharedActionData}
   * @param {object} options - Options
   * @param {string} [options.actionId=""] - The ID of the action to use, defaults to the first action
   * @param {number} [options.cost=null] - Cost override. Replaces charge cost or slot cost as appropriate.
   * @param {Event | null} [options.ev=null] - The event that triggered the use, if any
   * @param {boolean} [options.skipDialog=pf1.utils.internal.getSkipActionPrompt()] - Whether to skip the dialog for this action
   * @param {boolean} [options.chatMessage=true] - Whether to send a chat message for this action
   * @param {string} [options.dice=pf1.dice.D20RollPF.standardRoll] - The base dice to roll for this action
   * @param {string} [options.rollMode] - The roll mode to use for the chat message
   * @param {TokenDocument} [options.token] Token this action is for, if any.
   * @param {UseOptions} [options.options={}] Additional use options.
   * @throws {Error} - On some invalid inputs.
   * @returns {Promise<ActionUse | SharedActionData | void>} - Action use, shared data, or nothing.
   */
  async use({
    actionId = "",
    cost = null,
    ev = null,
    skipDialog = pf1.utils.internal.getSkipActionPrompt(),
    chatMessage = true,
    dice = pf1.dice.D20RollPF.standardRoll,
    rollMode,
    token,
    options = {},
  } = {}) {
    rollMode ||= game.settings.get("core", "rollMode");

    const scene = game.scenes.viewed;
    if (scene) {
      token ||= this.actor?.getDependentTokens({ scenes: [scene] })[0];
    }

    if (ev?.originalEvent) ev = ev.originalEvent;

    if (cost !== null && !Number.isSafeInteger(cost)) throw new Error(`Invalid value for cost override: ${cost}`);

    if (options.held) {
      // Convert human friendly options to internal types
      if (options.held === "twohanded") options.held = "2h";
      else if (options.held === "offhand") options.held = "oh";
    }

    // Prepare variables
    /** @type {SharedActionData} */
    const shared = {
      event: ev,
      action: null,
      item: null,
      token: null,
      rollData: {},
      skipDialog,
      chatMessage,
      dice,
      cost,
      fullAttack: true,
      useOptions: options,
      attackBonus: [],
      damageBonus: [],
      attacks: [],
      chatAttacks: [],
      rollMode,
      useMeasureTemplate: false,
      useTargets: false,
      conditionals: null,
      conditionalPartsCommon: {},
      casterLevelCheck: false, // TODO: Move to use-options
      concentrationCheck: false, // TODO: Move to use-options
      scriptData: {},
    };

    // Prevent reassigning the ActionUse's item and token
    Object.defineProperties(shared, {
      item: { value: this, writable: false, enumerable: true },
      token: { value: token, writable: false, enumerable: true },
    });

    // Old use method
    if (!this.hasAction) {
      await this.executeScriptCalls("use", {}, shared);
      rollMode = shared.rollMode || rollMode;
      if (shared.reject) return shared;

      // Deduct charges
      if (this.isCharged) {
        const chargeCost = cost ?? this.getDefaultChargeCost();
        if (this.charges < chargeCost) {
          if (this.isSingleUse) {
            return void ui.notifications.warn(game.i18n.localize("PF1.Error.NoQuantity"));
          }
          return void ui.notifications.warn("PF1.Error.InsufficientCharges", { format: { name: this.name } });
        }

        await this.addCharges(-chargeCost);
      }

      if (shared.hideChat !== true && chatMessage) {
        shared.descriptionOnly = true;
        shared.message = await this.displayCard({ rollMode });
      }

      await this.executeScriptCalls("postUse", {}, shared);

      return shared;
    }

    /** @type {Action | undefined} */
    let action;
    if (actionId) {
      action = this.actions.get(actionId);
      if (!action) throw new Error(`Could not find action by ID "${actionId}"`);
    } else if (this.actions.size > 1 && skipDialog !== true) {
      const actionId = await pf1.applications.ActionSelector.open({ document: this });
      action = this.actions.get(actionId);
    } else {
      action = this.defaultAction;
    }

    if (!action) {
      console.debug(`PF1 | Cancelled use of "${this.name}"`);
      return null; // No action chosen
    }

    // Prevent reassigning the ActionUse's action
    Object.defineProperties(shared, {
      action: { value: action, writable: false, enumerable: true },
    });

    if (shared.useOptions.ammo) {
      if (action.usesAmmo) {
        await this.update({ "system.ammo.default": shared.useOptions.ammo });
      } else {
        console.error("Attempted to set ammo for action that does not use ammo");
      }
    }

    // TODO: Remove this variable usage
    shared.useMeasureTemplate = action.hasTemplate && game.settings.get("pf1", "placeMeasureTemplateOnQuickRolls");
    shared.useTargets = action.hasTargets;

    return new ActionUse(shared).process({ skipDialog });
  }

  /**
   * Item specific conditional targets.
   *
   * @abstract
   * @param {Record<string, object>} results - Key to target mapping.
   */

  getConditionalTargets(results) {}

  /**
   * Item specific conditional sub targets.
   *
   * @abstract
   * @param {object} result - Result key to label mapping.
   */
  getConditionalSubTargets(result) {}

  /**
   * Finds, filters and alters changes relevant to a context, and returns the result (as an array)
   *
   * @remarks - Always returns empty array if no actor is present.
   * @param {"mattack"|"rattack"|"nattack"|"tattack"|"wdamage"|"sdamage"|"rwdamage"|"twdamage"|"mwdamage"|"ndamage"|"rdamage"|"tdamage"|"mdamage"} context - The given context.
   * @returns {ItemChange[]} - The matching changes.
   */
  getContextChanges(context = ["attack"]) {
    if (!this.actor) return [];
    const targets = this.getContextStack(context);
    return this.actor.changes.filter((c) => targets.has(c.target));
  }

  /**
   * Retrieve stack of contexts related to the one given.
   *
   * @private
   * @param {Array<string>} contexts Context subtarget ID array.
   * @returns {Set<string>} - Modified context array.
   */
  getContextStack(contexts) {
    const result = new Set(contexts);
    for (const context of contexts) {
      switch (context) {
        case "sattack":
        case "wattack":
        case "mattack":
        case "rattack":
        case "nattack":
        case "tattack":
          result.add("attack");
          break;
        case "wdamage":
        case "sdamage":
          result.add("damage");
          break;
        case "mwdamage":
        case "rwdamage":
        case "twdamage":
          result.add("damage");
          result.add("wdamage");
          break;
      }
    }

    // Add generic ranged damage for ranged weapon damage and thrown weapon damage
    if (result.has("rwdamage") || result.has("twdamage")) {
      result.add("rdamage");
    }

    return result;
  }

  /* -------------------------------------------- */

  /**
   * @hidden
   * @override
   * @param {object} [options] - Additional options
   * @returns {object} An object with data to be used in rolls in relation to this item.
   */
  getRollData(options) {
    const actor = this.actor;
    const result = { ...actor?.getRollData(options) };

    if (!actor) pf1.utils.rollData.addStatic(result);

    result.item = pf1.utils.deepClone(this.system);

    // Add @class
    const classTag = result.item.class;
    if (classTag) result.class = result.classes?.[classTag];

    // Add dictionary flag
    const tag = this.system.tag;
    result.item.dFlags = result.dFlags?.[tag];

    result.item.bFlags = Object.fromEntries(
      Object.entries(result.item.flags?.boolean ?? {}).map(([key, value]) => [key, value ? 1 : 0])
    );

    // Set aura strength
    if (this.isPhysical) {
      result.item.auraStrength = this.auraStrength;
      result.item.cl = this.effectiveCL;

      // Resize item
      if (this.system.resizing && result.size !== undefined) {
        result.item.size = result.size;
      }
    }

    // Add caster level
    // TODO: Replace with associated class level if higher?
    result.cl = result.item?.cl;

    this.system.getRollData?.(result);

    if (Hooks.events.pf1GetRollData?.length > 0) Hooks.callAll("pf1GetRollData", this, result);

    return result;
  }

  /* -------------------------------------------- */

  /**
   * Test if specified link can be created.
   *
   * @internal
   * @param {string} type - The type of link.
   * @param {Item} item - The target item to link to.
   * @param {object} [options] - Additional options
   * @returns {Promise<boolean>} Whether a link to the item is possible here.
   */
  async _canCreateItemLink(type, item, options = {}) {
    if (!(item instanceof Item)) throw new Error("Item must be instance of Item document");

    if (!["children", "supplements", "classAssociations"].includes(type))
      throw new Error(`Invalid link type: "${type}"`);

    // Don't create link to self
    if (item === this) return false;

    const sameActor = this.actor && item.actor === this.actor;

    // Link happens between items on same actor?
    const linkOnActor = type === "children";
    if (linkOnActor && !sameActor) {
      ui.notifications.warn("PF1.Warning.LinkOwnerMismatch", { localize: true });
      return false;
    }

    // Don't re-create existing links
    const links = this.system.links?.[type] || [];
    for (const link of links) {
      // Use slow matching method to ensure old style links aren't ignored
      const ti = await fromUuid(link.uuid, { relative: this.actor });

      // Duplicate
      if (ti === item) {
        if (type === "supplements" && options.interactive) {
          const templateData = {
            entries: [
              {
                name: ti.name,
                uuid: ti.uuid,
                type: game.i18n.localize(CONFIG.Item.typeLabels[ti.type]),
              },
            ],
            header: game.i18n.localize("PF1.Dialog.DuplicateLink.Confirm"),
          };

          const msg = await foundry.applications.handlebars.renderTemplate(
            "systems/pf1/templates/internal/consequence-list.hbs",
            templateData
          );

          const keep = await foundry.applications.api.DialogV2.confirm({
            window: { title: "PF1.Dialog.DuplicateLink.Title", icon: "fa-solid fa-clone" },
            classes: ["pf1-v2", "duplicate-link"],
            content: msg,
            modal: true,
          });

          if (!keep) return false;
          break;
        } else {
          ui.notifications.warn("PF1.Warning.NoMultiLink", { localize: true });
          return false;
        }
      }
    }

    switch (type) {
      case "supplements":
        // Must NOT be on actor
        if (item.actor) {
          ui.notifications.error("PF1.Warning.LinkOnlyUnowned", { localize: true });
          return false;
        }
        return true;
      case "children":
        return true;
    }

    return false;
  }

  /**
   * @internal
   * @param {string} type - The type of link.
   * @param {object} item - The target item to link to.
   * @param {string} uuid - The link identifier for the item.
   * @returns {Array} An array to insert into this item's link data.
   */
  _generateLinkData(type, item, uuid) {
    const result = {
      name: item.name,
      uuid,
    };

    // Remove name for various links
    switch (type) {
      case "supplements":
        // System packs are assumed static
        if (game.packs.get(item.pack)?.metadata.packageType === "system") {
          delete result.name;
        }
        break;
      case "children":
        // Actor local links
        delete result.name;
        break;
    }

    return result;
  }

  /**
   * Creates a link to another item.
   *
   * @param {"children"|"charges"|"supplement"|"classAssociations"} type - The type of link.
   * @param {Item} item - The target item to link into this.
   * @param {object} [extraData] - Additional data to store int he link
   * @param {object} [options] - Additional options
   * @returns {Promise<boolean>} - Whether a link was created.
   */
  async createItemLink(type, item, extraData, options = {}) {
    if (!(await this._canCreateItemLink(type, item, options))) {
      console.warn(`Can not create "${type}" link for ${item.name} [${item.uuid}] in ${this.name}`);
      return false;
    }

    const links = this.toObject().system.links?.[type] ?? [];

    const uuid = this.actor ? item.getRelativeUUID(this.actor) : item.uuid;

    const linkData = this._generateLinkData(type, item, uuid);
    if (extraData) foundry.utils.mergeObject(linkData, extraData);
    links.push(linkData);

    const itemUpdate = { _id: this.id, [`system.links.${type}`]: links };

    if (this.actor) {
      await this.actor.updateEmbeddedDocuments("Item", [itemUpdate]);
    } else {
      await this.update(itemUpdate);
    }

    // Call link creation hook
    Hooks.callAll("pf1CreateItemLink", this, linkData, type);

    return true;
  }

  /**
   * Get item links of type
   *
   * @param {string} type - Link type
   * @param {boolean} includeLinkData - Include link data, return value changes from item array to object array
   * @param {object} [options={}] - Additional options
   * @param {Set} [options._results] - Internal use only.
   * @param {boolean} [options.recursive=false] - Retrieved linked items recursively.
   * @returns {Promise<Item[]|object[]>} - Linked items, or objects with linked items and additional data
   */
  async getLinkedItems(type, includeLinkData = false, { recursive = false, _results } = {}) {
    const items = this.system.links?.[type];
    if (!items) return [];

    const results = _results ?? new Set();
    for (const l of items) {
      if (!l.uuid) continue;
      const item = await fromUuid(l.uuid, { relative: this.actor });
      if (item) {
        if (includeLinkData) {
          if (results.some((i) => i.item === item)) continue;
        } else if (results.has(item)) continue;

        if (includeLinkData) results.add({ item, linkData: l });
        else results.add(item);

        // Recursive
        if (type !== "charges" && recursive) {
          await item.getLinkedItems(type, { recursive, includeLinkData, _results: results });
        }
      }
    }

    return [...results];
  }

  /**
   * Retrieve list of linked items for a type, synchronously.
   * Intended mainly for fetching child or charge links quickly.
   *
   * @example
   * ```js
   * const childItems = item.getLinkedItemsSync("children");
   * ```
   *
   * @param {string} type Link type, e.g. "children", "charges", or "classAssociations"
   * @param {object} [options={}] - Additional options
   * @param {boolean} [options.recursive=false] - Retrieve links recursively.
   * @param {Set<string>} [options._results] - Internal use only
   * @returns {Item[]|object[]} Linked items or their compendium index data
   */
  getLinkedItemsSync(type, { recursive = false, _results } = {}) {
    const links = this.system.links?.[type];
    if (!links) return [];

    const results = _results ?? new Set();
    for (const linkData of links) {
      if (!linkData.uuid) continue;

      const parsed = foundry.utils.parseUuid(linkData.uuid, { relative: this.actor });
      const item = this.actor?.items.get(parsed?.id);
      if (!item || results.has(item)) continue;
      results.add(item);

      // Recursive
      if (type !== "charges" && recursive) {
        item.getLinkedItemsSync(type, { recursive, _results: results });
      }
    }

    return [...results];
  }

  /**
   * Get all items linked by any means.
   *
   * @returns {Promise<Item[]>} - Linked items
   */
  async getAllLinkedItems() {
    const result = [];

    for (const items of Object.values(this.system.links ?? {})) {
      for (const l of items) {
        if (!l.uuid) continue;
        const item = await fromUuid(l.uuid, { relative: this.actor });
        if (item) result.push(item);
      }
    }

    return result;
  }

  /**
   * Removes all link references to an item.
   *
   * @param {string} uuid - The UUID of the item to remove links to.
   * @param {object} [options={}] - Additional options
   * @param {boolean} [options.commit=true] - Commit changes to database. If false, resulting update data is returned instead.
   * @returns {Promise<Item|object|undefined>} - Updated document, update data, or undefined
   */
  async removeItemLink(uuid, { commit = true } = {}) {
    const updateData = {};
    for (const [type, linkItems] of Object.entries(this.system.links ?? {})) {
      const items = foundry.utils.deepClone(linkItems);
      const idx = items.findIndex((item) => item.uuid === uuid);
      if (idx !== -1) {
        items.splice(idx, 1);
        updateData[`system.links.${type}`] = items;
      }
    }

    if (!foundry.utils.isEmpty(updateData)) {
      if (commit) return this.update(updateData);
      return updateData;
    }
  }

  /**
   * Generates lists of change targets this item can have.
   *
   * @param {string} target - The target key, as defined in PF1.buffTargets.
   * @returns {Record<string, string>} A list of changes
   */
  getChangeTargets(target) {
    const result = {};
    // Add specific skills
    if (target === "skill") {
      if (this.actor) {
        const skills = this.actor.allSkills;
        for (const skillId of skills) {
          const skl = this.actor.getSkillInfo(skillId);
          if (skl.subSkills) {
            for (const [subSklId, subSkl] of Object.entries(skl.subSkills)) {
              result[`skill.${skillId}.${subSklId}`] = `${skl.name} (${subSkl.name})`;
            }
          } else {
            result[`skill.${skillId}`] = skl.name || pf1.config.skills[skillId]?.label || skillId;
          }
        }
      } else {
        for (const [sklId, skl] of Object.entries(pf1.config.skills)) {
          result[`skill.${sklId}`] = skl.label;
        }
      }
    }
    // Add static subtargets
    else if (foundry.utils.hasProperty(pf1.config.buffTargets, target)) {
      for (const [k, v] of Object.entries(pf1.config.buffTargets[target])) {
        if (!k.startsWith("_") && !k.startsWith("~")) result[k] = v;
      }
    }

    return result;
  }

  /**
   * Sets a boolean flag on this item.
   *
   * @param {string} flagName - The name/key of the flag to set.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async addItemBooleanFlag(flagName, context = {}) {
    flagName = String(flagName)
      .replaceAll(/[^\w_-]/g, "-")
      .replace(/^-+/, "_");

    const flagData = this.system.toObject().flags?.boolean ?? [];
    const flags = new Set(flagData);

    if (!flags.has(flagName)) {
      flags.add(flagName);
      await this.update({ "system.flags.boolean": [...flags] }, context);
      return true;
    }

    return false;
  }

  /**
   * Removes a boolean flag from this item.
   *
   * @param {string} flagName - The name/key of the flag to remove.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async removeItemBooleanFlag(flagName, context = {}) {
    const flagData = this.system.toOBject().flags?.boolean ?? [];
    const flags = new Set(flagData);

    if (flags.has(flagName)) {
      flags.delete(flagName);
      await this.update({ "system.flags.boolean": [...flags] }, context);
      return true;
    }

    return false;
  }

  /**
   * @param {string} flagName - The name/key of the flag on this item.
   * @returns {boolean} Whether the flag was found on this item.
   */
  hasItemBooleanFlag(flagName) {
    const flags = this.system.flags?.boolean ?? new Set();
    return flags.has(flagName);
  }

  /**
   * Get all item boolean flags as array.
   *
   * @returns {string[]} - Flag keys
   */
  getItemBooleanFlags() {
    const flags = new Set(this.system.toObject().flags?.boolean ?? []);

    return [...flags];
  }

  /**
   * Sets a dictionary flag value on this item.
   *
   * @param {string} flagName - The name/key of the flag to set.
   * @param {number|string} value - The flag's new value.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async setItemDictionaryFlag(flagName, value, context = {}) {
    flagName = String(flagName)
      .replaceAll(/[^\w_-]/g, "-")
      .replace(/^-+/, "_");
    const flags = this.system.flags?.dictionary ?? {};

    if (flags[flagName] !== value) {
      await this.update({ [`system.flags.dictionary.${flagName}`]: value }, context);
      return true;
    }

    return false;
  }

  /**
   * Removes a dictionary flag from this item.
   *
   * @param {string} flagName - The name/key of the flag to remove.
   * @param {object} context Update context
   * @returns {Promise<boolean>} Whether something was changed.
   */
  async removeItemDictionaryFlag(flagName, context = {}) {
    const flags = this.system.flags?.dictionary ?? {};

    if (flags[flagName] !== undefined) {
      await this.update({ [`system.flags.dictionary.-=${flagName}`]: null }, context);
      return true;
    }

    return false;
  }

  /**
   * @param {string} flagName - The name/key of the flag to get.
   * @returns {string|number|undefined} The value stored in the flag.
   */
  getItemDictionaryFlag(flagName) {
    const flags = this.system.flags?.dictionary || {};
    return flags[flagName];
  }

  /**
   * Get all item dictionary flags as array of objects.
   *
   * @returns {Record<string, *>} - All dictionary flags
   */
  getItemDictionaryFlags() {
    const flags = this.system.flags?.dictionary || {};
    return flags;
  }

  /**
   * Attack sources for a specific action.
   *
   * @param {string} actionId Action ID
   * @param {object} [options={}] - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @returns {object[]|undefined} Array of value and label pairs for attack bonus sources on the main attack, or undefined if the action is missing.
   */
  getAttackSources(actionId, { rollData } = {}) {
    actionId ??= this.defaultAction?.id;

    /** @type {pf1.components.Action} */
    const action = this.actions.get(actionId);
    if (!action) return;

    const sources = [];

    const actorData = this.actor?.system,
      itemData = this.system;

    if (!actorData) return sources;
    rollData ??= action.getRollData();

    const describePart = (value, name, modifier, sort = 0, id, builtIn = false) => {
      // biome-ignore lint/suspicious/noDoubleEquals: MAY be catching strings also?
      if (value == 0) return;
      sources.push({ value, name, modifier, sort, id, builtIn });
    };

    const isManeuver = action.isCombatManeuver;

    // Unreliable melee/ranged identification
    const sizeBonus = Object.values(isManeuver ? pf1.config.sizeSpecialMods : pf1.config.sizeMods)[rollData.size] || 0;

    // Add size bonus
    if (sizeBonus !== 0) describePart(sizeBonus, game.i18n.localize("PF1.Size"), "size", -20);

    const changeSources = action.attackSources;

    const effectiveChanges = getHighestChanges(changeSources);
    for (const ic of effectiveChanges) {
      let value = ic.value;
      // BAB override
      if (action.bab && ic._id === "_bab") {
        value = RollPF.safeRollSync(ic.formula, rollData).total || 0;
      }
      describePart(value, ic.flavor, ic.type, -800);
    }

    if (action.ability.attack) {
      const ablMod = actorData.abilities?.[action.ability.attack]?.mod ?? 0;
      describePart(ablMod, pf1.config.abilities[action.ability.attack], "untyped", -50);
    }

    // Attack bonus formula
    // TODO: Don't pre-eval
    const bonusRoll = RollPF.safeRollSync(action.attackBonus || "0", rollData, undefined, undefined, {
      minimize: true,
    });
    if (bonusRoll.total !== 0)
      describePart(bonusRoll.total, bonusRoll.flavor ?? game.i18n.localize("PF1.AttackRollBonus"), "untyped", -100);

    // Masterwork or enhancement bonus
    // Only add them if there's no larger enhancement bonus from some other source
    const virtualEnh = action.enhancementBonus ?? (itemData.masterwork ? 1 : 0);
    if (!effectiveChanges.some((i) => i.type === "enh" && i.value > virtualEnh)) {
      if (Number.isFinite(action.enhancementBonus) && action.enhancementBonus !== 0) {
        describePart(action.enhancementBonus, game.i18n.localize("PF1.EnhancementBonus"), "enh", -300, "enhancement");
      } else if (itemData.masterwork) {
        describePart(1, game.i18n.localize("PF1.Masterwork"), "enh", -300, "masterwork");
      }
    }

    // Add proficiency penalty
    try {
      if (!this.system.getProficiency(true)) {
        describePart(-4, game.i18n.localize("PF1.Proficiency.Penalty"), "untyped", -500, undefined, true);
      }
    } catch {
      // Ignore proficiency incompatibility.
    }

    // Broken condition
    if (this.system.isBroken) {
      describePart(-2, game.i18n.localize("PF1.Broken"), "untyped", -500, undefined, true);
    }

    // Add secondary natural attack penalty
    if (action.naturalAttack.primary !== true && itemData.subType === "natural") {
      const attackBonus = action.naturalAttack?.secondary?.attackBonus || pf1.config.naturalAttacks.secondary.penalty;
      const secondaryModifier = RollPF.safeRollSync(`${attackBonus}`, rollData).total ?? 0;
      describePart(secondaryModifier, game.i18n.localize("PF1.SecondaryAttack"), "untyped", -400, this.unsetFlag, true);
    }

    // Conditional modifiers
    const conditionals = action.conditionals.filter(
      (c) => c.default && c.modifiers.find((sc) => sc.target === "attack")
    );
    for (const c of conditionals) {
      for (const cc of c.modifiers) {
        if (cc.subTarget === "allAttack") {
          const bonusRoll = RollPF.safeRollSync(cc.formula, rollData, undefined, undefined, { minimize: true });
          if (bonusRoll.err) {
            console.error("PF1 | Bad Conditional Formula:", cc.formula, "\n", cc, "\n", bonusRoll.err);
          }
          const isRng = !bonusRoll.isDeterministic;
          if (bonusRoll.total === 0 && !isRng) continue;
          const value = isRng ? bonusRoll.formula : bonusRoll.total;
          describePart(value, c.name, cc.type, -5_000, undefined, cc.builtIn);
        }
      }
    }

    return sources.sort((a, b) => b.sort - a.sort);
  }

  /**
   * Return attack sources for default action.
   *
   * @returns {object[]|undefined} Array of value and label pairs for attack bonus sources on the main attack.
   */
  get attackSources() {
    return this.getAttackSources(this.defaultAction.id);
  }

  getAllDamageSources(actionId) {
    return this.actions.get(actionId)?.allDamageSources;
  }

  /**
   * Generic damage source retrieval for default action, includes default conditionals and other item specific modifiers.
   *
   * @returns {ItemChange[]|undefined} All relevant changes, or undefined if action was not found.
   */
  get allDamageSources() {
    return this.getAllDamageSources(this.defaultAction.id);
  }

  /**
   * Is this item inside a container?
   *
   * @type {boolean}
   */
  get inContainer() {
    return !!this.parentItem;
  }

  /**
   * Root item.
   *
   * Specifically the item at bottom of the container tree.
   *
   * @internal
   * @type {Item}
   */
  get rootItem() {
    return this.parentItem?.rootItem ?? this;
  }

  /**
   * @hidden
   * @override
   */
  async _buildEmbedHTML(config, options = {}) {
    const embed = await super._buildEmbedHTML(config, options);
    if (!embed) {
      return this._embedDescription(config, options);
    }
    return embed;
  }

  /**
   * @override
   * @hidden
   */
  async _createInlineEmbed(content, config, options) {
    const { cite, caption, inline, label } = config ?? {};

    // Turn into book-like reference representation
    // If caption is not disabled or this is not explicitly inline (figure embed uses inline embed internally)
    if (caption === false || inline !== true) {
      return super._createInlineEmbed(content, config, options);
    }

    // Use explicit label or item name with ability type if it has one
    const displayName =
      label ??
      (this.system.abilityType
        ? `${this.getName()} (${pf1.config.abilityTypes[this.system.abilityType]?.short})`
        : this.getName());

    // Include content link to match `@Embed` behavior
    /**
     * @type {HTMLLinkElement}
     */
    const enrichedHeader = cite === false ? displayName : this.toAnchor({ name: displayName });

    /** @type {HTMLElement | undefined} */
    const firstElement = content.firstElementChild;

    if (firstElement instanceof HTMLParagraphElement) {
      // If the first child is a paragraph, we need to insert the header at start of it (so we don't break it)
      firstElement.prepend(enrichedHeader, ": ");
    } else if (firstElement) {
      // For any other HTML tag case we just create a paragraph and insert the header
      const paragraph = document.createElement("p");
      paragraph.append(enrichedHeader, ": ");
      content.prepend(paragraph);
    } else {
      // Abnormal content likely due to manual update, validity not important
      if (content.textContent) {
        content.prepend(enrichedHeader, ": ");
      } else {
        content.append(enrichedHeader);
      }
    }

    // See Document#_createInlineEmbed
    const embed = new foundry.applications.elements.HTMLDocumentEmbedElement();
    if (content instanceof HTMLCollection) embed.append(...content);
    else embed.append(content);
    return embed;
  }

  /**
   * Copy from {@link foundry.documents.JournalEntryPage#_embedTextPage}
   *
   * @override
   * @hidden
   * @param config
   * @param options
   * @see {@link foundry.documents.JournalEntryPage#_embedTextPage}
   */
  async _embedDescription(config, options = {}) {
    options = { ...options, relativeTo: this };

    const {
      secrets = options.secrets ?? this.isOwner,
      documents = options.documents,
      links = options.links,
      rolls = options.rolls,
      embeds = options.embeds,
      header = config.header ?? false,
    } = config;

    foundry.utils.mergeObject(options, { secrets, documents, links, rolls, embeds });

    const template = document.createElement("template");
    const content = await this.getDescription({ header, identified: this.system.showIdentified !== false });
    template.innerHTML = await foundry.applications.ux.TextEditor.implementation.enrichHTML(content, options);

    return template.content;
  }

  /**
   * @override
   * @hidden
   */
  render(force, context) {
    super.render(force, context);

    // Render actions, but only if system data was changed
    if (context?.renderContext === "updateItem" && "system" in context.renderData) {
      for (const action of this.actions) {
        action.render(force, foundry.utils.deepClone(context));
      }
    }
  }

  // DEPRECATED FUNCTIONS

  /**
   * @deprecated
   */
  getWeightMultiplier() {
    return this.system.getWeightMultiplier();
  }

  /**
   * @deprecated
   */
  getCostMultiplier() {
    return this.system.getCostMultiplier();
  }
}
