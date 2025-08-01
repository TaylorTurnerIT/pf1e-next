import { ItemPF } from "./item-pf.mjs";

/**
 * Abstract class for physical items.
 */
export class ItemPhysicalPF extends ItemPF {
  /**
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return;

    // Convert .hp.value into .hp.offset
    const hp = changed.system?.hp;
    if (hp?.value !== undefined) {
      let max = this.system.hp?.max ?? 0;
      const oldBase = this.system.hp?.base;
      if (hp.base !== undefined && hp.base !== oldBase) {
        max += hp.base - oldBase;
      }
      hp.offset ??= hp.value - max;
      delete hp.value;
    }

    await this._resetChargesOnQuantityUpdate(changed);
  }

  /**
   * @inheritDoc
   * @internal
   */
  static system = Object.freeze(foundry.utils.mergeObject(super.system, { isPhysical: true }, { inplace: false }));

  /**
   * @internal
   * @param {object} system - System data
   */
  _preUpdateNumericValueGuard(system) {
    super._preUpdateNumericValueGuard(system);

    if (system.quantity !== undefined && (!Number.isSafeInteger(system.quantity) || system.quantity < 0)) {
      system.quantity = 0;
    }
    if (system.price !== undefined && !Number.isFinite(system.price)) {
      system.price = 0;
    }
    if (system.unidentified?.price !== undefined && !Number.isFinite(system.unidentified.price)) {
      system.unidentified.price = 0;
    }
    if (system.hardness !== undefined && (!Number.isSafeInteger(system.hardness) || system.hardness < 0)) {
      system.hardness = 0;
    }
    if (system.hp?.value !== undefined && !Number.isSafeInteger(system.hp.value)) {
      system.hp.value = 0;
    }
    if (system.hp?.max !== undefined && (!Number.isSafeInteger(system.hp.max) || system.hp.max < 0)) {
      system.hp.max = 0;
    }
  }

  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    const extraData = {};

    // Items for NPCs should be unidentified by default if unknown
    if (
      data.system?.identified === undefined &&
      this.actor && // Has actor, ignore otherwise
      this.actor.type !== "character" && // Any NPCs
      !this.actor?.hasPlayerOwner // Player owned actors ignore this
    ) {
      extraData["system.identified"] = false;
    }

    // No HP defined, old or new
    if (data.system?.hp?.base === undefined && data.system?.hp?.max === undefined) {
      extraData["system.hp.base"] = 10;
    }

    if (!foundry.utils.isEmpty(extraData)) {
      this.updateSource(extraData);
    }
  }

  /**
   * @override
   * @param {object} data - Creation data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onCreate(data, context, userId) {
    super._onCreate(data, context, userId);

    // Simulate equipping items    {
    if (this.system.equipped === true) {
      this.executeScriptCalls("equip", { equipped: true });
    }

    // Quantity change
    const quantity = this.system.quantity || 0;
    if (quantity > 0) {
      this.executeScriptCalls("changeQuantity", { quantity: { previous: 0, new: quantity } });
    }
  }

  /**
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    // Call 'equip' script calls
    const equipped = changed.system?.equipped;
    if (equipped != null) {
      this.executeScriptCalls("equip", { equipped });
    }
  }

  _onMemorizedUpdate(changed, context) {
    // Call 'changeQuantity' script calls
    const oldQuantity = this._memoryVariables?.quantity;
    if (oldQuantity !== undefined) {
      const quantity = {
        previous: oldQuantity,
        new: this.system.quantity,
      };

      if (quantity.new != null && quantity.new !== quantity.previous) {
        this.executeScriptCalls("changeQuantity", { quantity });
      }
    }

    // Must call super last or the memory data gets cleared too soon
    super._onMemorizedUpdate(changed, context);
  }

  /**
   * @internal
   * @override
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    if (game.users.get(userId)?.isSelf) {
      if (this.system.equipped === true) {
        this.executeScriptCalls("equip", { equipped: false });
      }

      if (this.system.quantity > 0) {
        this.executeScriptCalls("changeQuantity", { quantity: { previous: this.system.quantity, new: 0 } });
      }
    }
  }

  /** @inheritDoc */
  _activeStateChange(changed) {
    return changed.system?.equipped;
  }

  /**
   * Reset charges when quantity is changed to simulate a stack.
   *
   * - If charges are 0
   * - ... and quantity is reduced, reset to max
   *
   * @param {object} changed - Changed data
   */
  async _resetChargesOnQuantityUpdate(changed) {
    // Don't care if charges are linked
    if (this.links.charges) return;

    // Only if quantity changed
    const newQuantity = changed.system.quantity;
    if (newQuantity === undefined) return;
    // Don't touch if quantity is increased or remains the same
    if ((newQuantity || 0) >= (this.system.quantity || 0)) return;

    // Avoid overwriting value if the update is modifying it.
    if (changed.system.uses?.value !== undefined) return;

    const oldUses = this.system.uses ?? {};
    if (oldUses.per && oldUses.value === 0 && oldUses.max > 0) {
      const update = await this.recharge({ period: "any", commit: false });
      if (update) {
        changed.system.uses ??= {};
        changed.system.uses.value = update.system.uses.value;
      }
    }
  }

  /** @override */
  prepareBaseData() {
    // Set visible name
    if (this.showUnidentifiedData) {
      this.name = this.system.unidentified?.name || this._source.name;
    } else {
      this.name = this._source.name;
    }

    // Ensure some base data has values
    this.system.size ||= "med";
    this.system.weight ??= {};
    this.system.weight.value ||= 0;
    this.system.quantity ||= 0;

    super.prepareBaseData();

    const itemData = this.system;
    // Init base weight values in case they're missing.
    itemData.weight ??= {};
    itemData.weight.value ??= 0;
    itemData.weight.total = 0;
    itemData.weight.converted ??= {};

    this.prepareDurability();
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Physical items
    if (this.isPhysical && this.showUnidentifiedData) {
      // Set unidentified description for players
      this.system.description.value = this.system.description.unidentified;
    }
  }

  /**
   * Prepare dependent data for contained items.
   *
   * @inheritDoc
   */
  _prepareDependentData(final = false) {
    super._prepareDependentData(final);
    this.prepareWeight();
  }

  /** @inheritDoc */
  async setActive(active, context) {
    return this.update({ "system.equipped": active }, context);
  }

  /** @inheritDoc */
  get isActive() {
    const hp = this.system.hp?.value || 0;
    if (hp <= 0) return false; // Destroyed
    if (this.system.quantity <= 0) return false;
    return this.system.equipped ?? false;
  }

  /**
   * Determines if the item is equipped.
   *
   * @inheritDoc
   */
  get activeState() {
    return this.system.equipped || false;
  }

  /**
   * Prepare hardness and hit points
   *
   * @internal
   */
  prepareDurability() {
    const system = this.system;

    const enh = system.enh || system.armor?.enh || 0;
    const hardness = this._source.system.hardness || 0;

    system.hardness = {
      base: hardness,
      total: hardness + pf1.config.itemEnhancementMods.hardness * enh,
    };

    // Establish HP structure
    system.hp ??= {};
    system.hp.base ??= 10;
    system.hp.offset ||= 0;
    system.hp.max = this._sizeAdjustedHealth() + pf1.config.itemEnhancementMods.hp * enh;
    system.hp.value = Math.max(0, system.hp.max + system.hp.offset);
  }

  /**
   * Adjust HP value by item size.
   *
   * In reference to rules established at Table 7-12 of CRB p. 175
   *
   * @see {@link https://aonprd.com/Rules.aspx?ID=126}
   *
   * @internal
   * @returns {number} - Size adjusted health
   */
  _sizeAdjustedHealth() {
    let hp = this.system.hp?.base || 10;

    // Adjust HP per size
    let itemSize = Object.keys(pf1.config.actorSizes).indexOf(this.system.size || "med");
    if (itemSize < 0) itemSize = 4;
    while (itemSize !== 4) {
      if (itemSize > 4) {
        hp *= 2;
        itemSize--;
      } else if (itemSize < 4) {
        hp /= 2;
        itemSize++;
      }
    }

    return Math.max(1, Math.floor(hp));
  }

  /**
   * Prepare this item's {@link ItemWeightData}
   *
   * @param {boolean} [initialize=true] - Initialize. Only used by containers.
   */
  prepareWeight(initialize = true) {
    const itemData = this.system;
    const weight = itemData.weight;

    // Adjust base weight
    // Altering weight.value directly will corrupt the weight
    const baseWeight = weight.value * this.getWeightMultiplier();

    if (initialize) weight.total = 0;

    weight.total += baseWeight * itemData.quantity;

    // Convert weight according metric system (lb vs kg)
    weight.converted.value = pf1.utils.convertWeight(baseWeight);
    weight.converted.total = pf1.utils.convertWeight(weight.total);
  }

  /**
   * Return weight multiplier affecting this item.
   *
   * Such as item size dictating how heavy an armor is.
   *
   * @returns {number} - Multiplier, 1 for most items regardless of size.
   */
  getWeightMultiplier() {
    return 1;
  }

  /**
   * Weight scaling
   *
   * For use with {@link getWeightMultiplier()} across item types
   *
   * @internal
   * @returns {number} - Weight multiplier
   */
  _getArmorWeightMultiplier() {
    // Scale weight for weapons, armor and shields
    const actorSize = Object.keys(pf1.config.sizeChart)[this.actor?.system.traits?.size?.value];
    const itemSize = this.system.size || "med";
    const size = this.system.resizing ? actorSize || itemSize : itemSize;
    const mult = pf1.config.armorWeight[size];
    return mult ?? 1;
  }

  /**
   * Return cost multiplier affecting this item.
   *
   * Such as item size dictating how costly an armor is.
   *
   * @returns {number} - Multiplier, 1 for most items regardless of size.
   */
  getCostMultiplier() {
    return 1;
  }

  _getArmorCostMultiplier() {
    // Scale weight for weapons, armor and shields
    const itemSize = this.system.size || "med";
    const tables = pf1.config.armorCost;
    const forNonHumanoid = this.system.nonhumanoid === true;
    const forHumanoid = !forNonHumanoid;
    const costTable = forHumanoid ? tables.humanoid : tables.nonhumanoid;
    const mult = costTable[itemSize];
    return mult ?? 1;
  }

  /**
   * Returns the displayed value of an item according to multiple options
   *
   * @param {object} [options] - Various optional parameters affecting value calculations
   * @param {boolean} [options.recursive=true] - Whether the value of contained items should be included
   * @param {number} [options.sellValue=0.5] - The sell value multiplier
   * @param {boolean} [options.inLowestDenomination=false] - Whether the value should be returned in the lowest denomination
   * @param {boolean} [options.forceUnidentified=false] - Override whether the value should use the unidentified price
   * @param {boolean} [options.single=false] - Return value of singular item instead of the actual stack. Disables recursive option.
   * @param {boolean} [options.identical=false] - Treat all items in stack as identical (same number of charges).
   * @param {boolean} [options.maximized=false] - Pretend as if the items were fresh  (full charges)
   * @returns {number} The item's value
   */
  getValue({
    // eslint-disable-next-line no-unused-vars
    recursive = true, // Not used by all types, so unused in this base implementation
    sellValue = 0.5,
    inLowestDenomination = false,
    forceUnidentified = false,
    single = false,
    identical = false,
    maximized = false,
  } = {}) {
    const hasFiniteCharges = this.hasFiniteCharges;
    const maxChargesValue = hasFiniteCharges ? this.maxCharges : 0;
    const remainingCharges = hasFiniteCharges ? (maximized ? maxChargesValue : this.charges) : 0;

    const getActualValue = (identified = true, maxCharges = false) => {
      let value = 0;
      if (identified) value = this.system.price || 0;
      else value = this.system.unidentified?.price || 0;

      // Add charge price
      if (identified && hasFiniteCharges) {
        let charges = maxCharges ? maxChargesValue : remainingCharges;
        if (!Number.isFinite(charges) || charges < 0) charges = 0;
        value += (this.system.uses?.pricePerUse ?? 0) * charges;
      }

      // Apply cost multiplier
      value *= this.getCostMultiplier();

      if (inLowestDenomination) value *= pf1.config.currency.standardRate;
      if (this.isBroken) value *= pf1.config.costMultipliers.broken;
      if (this.system.timeworn) {
        if (hasFiniteCharges && remainingCharges === 0) value *= pf1.config.costMultipliers.depleted;
        else value *= pf1.config.costMultipliers.timeworn;
      }
      return value;
    };

    // Increase value by quantity
    const isIdentified = forceUnidentified ? false : !this.showUnidentifiedData;
    const quantity = single ? 1 : this.system.quantity || 0;
    let result = getActualValue(isIdentified);
    if (quantity > 1) {
      // If charged item, add rest of the stack as if they had full charges
      if (hasFiniteCharges && identical !== true) result += getActualValue(isIdentified, true) * (quantity - 1);
      // Otherwise just multiply
      else result *= quantity;
    }

    // Modify sell value
    if (!(this.type === "loot" && ["tradeGoods", "treasure"].includes(this.subType))) result *= sellValue;

    return result;
  }

  /**
   * @remarks
   * Checks if the item is equipped and has quantity.
   * @inheritDoc
   */
  get canUse() {
    return this.system.equipped && this.system.quantity > 0;
  }

  /**
   * Broken state
   *
   * Tests both explicit broken override and current health.
   *
   * @type {boolean}
   */
  get isBroken() {
    if (this.system.broken) return true;

    const hp = this.system.hp ?? {};
    const hpMax = hp.max ?? 0;
    if (hpMax > 0) {
      const hpCur = hp.value ?? 0;
      const brokenThreshold = Math.floor(hpMax / 2);
      return hpCur <= brokenThreshold;
    }

    return false;
  }

  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });

    labels.broken = this.isBroken;

    const itemData = this.system;

    // Equipped label
    const checkYes = '<i class="fa-solid fa-check"></i>';
    const checkNo = '<i class="fa-solid fa-times"></i>';
    const checkDisabled = '<i class="fa-solid fa-dash"></i>';

    labels.equipped = "";
    if (!itemData.quantity) labels.equipped = checkDisabled;
    else if (itemData.equipped === true) labels.equipped = checkYes;
    else labels.equipped = checkNo;

    // Carried label
    labels.carried = "";
    if (!itemData.quantity) labels.carried = checkDisabled;
    else if (itemData.carried === true) labels.carried = checkYes;
    else labels.carried = checkNo;

    // Identified label
    labels.identified = "";
    if (itemData.identified === true) labels.identified = checkYes;
    else labels.identified = checkNo;

    return labels;
  }

  /** @inheritDoc */
  adjustContained() {
    super.adjustContained();

    this.system.carried = true;

    // Auto-unequip
    if (!this.canEquip) this.system.equipped = false;
  }

  /**
   * Can equip currently?
   *
   * @type {boolean}
   */
  get canEquip() {
    return !this.inContainer;
  }

  /**
   * @remarks
   * Identified state is the only thing that can alter the result.
   * @override
   * @inheritDoc
   */
  getName(forcePlayerPerspective = false) {
    if (game.user.isGM && forcePlayerPerspective) {
      if (this.system.identified === false) return this.system.unidentified?.name || this.name;
    }
    return this.name;
  }

  /** @inheritDoc */
  get showUnidentifiedData() {
    return !game.user.isGM && this.system.identified === false;
  }

  /**
   * The default spell school of this items aura, if any
   *
   * @type {string|null}
   */
  get defaultSchool() {
    return null;
  }

  /** @inheritDoc */
  _addTypeRollData(result) {
    // Convert size string to number
    result.item.size = Object.keys(pf1.config.actorSizes).indexOf(result.item.size);

    // Overwrite broken state
    result.item.broken = this.isBroken;
  }
}

/**
 * @typedef {object} ItemWeightData
 * An item's `weight` data. The only property to be stored is `value`, from which all other values are derived.
 * @see {@link ItemPF.prepareWeight} for generation
 * @remarks A weight property is considered "effective" if it is the value that is added to its parent's weight.
 *          An item with a weight of 10 lbs in a container with 50% weight reduction would increase
 *          the container's effective `weight.total` by 5 lbs, but increases the container's `weight.contents` weight by 10 lbs.
 * @property {number} value - The weight of a single item instance, in lbs
 * @property {number} total - The effective total weight of the item (including quantity and contents), in lbs
 * @property {number} [currency] - Effective weight of contained currency for containers, in lbs
 * @property {number} [contents] - Weight of contained items and currency, in lbs
 * @property {object} converted - Weight of this item, converted to the current unit system
 * @property {number} converted.value - The weight of a single item instance, in world units
 * @property {number} converted.total - The effective total weight of the item (including quantity and contents), in world units
 * @property {number} [converted.contents] - Weight of contained items and currency, in world units
 */
