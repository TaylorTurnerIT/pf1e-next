import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * @hideconstructor
 */
export class ContainerModel extends PhysicalItemModel {
  /**
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "container",
    label: "CONFIG.Item.typeLabels.container",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ action: false }),
      // Contained items
      // This is not correct definition but there's no point in wasting effort for it
      // https://gitlab.com/foundryvtt_pathfinder1e/foundryvtt-pathfinder1/-/issues/3079
      items: new fields.ObjectField({ ...optional }),
      weight: new fields.SchemaField(
        {
          value: new fields.NumberField({ min: 0, ...optional }),
          reduction: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, ...optional }),
              percent: new fields.NumberField({ min: 0, ...optional }),
            },
            { ...optional }
          ),
          max: new fields.NumberField({ min: 0, nullable: true, ...optional }),
        },
        { ...optional }
      ),
      currency: new fields.TypedObjectField(
        new fields.NumberField({ integer: true, min: 0 }),
        {
          ...optional,
        },
        {
          validateKey: (key) => {
            if (!/^[a-z]{2,}$/i.test(key)) {
              throw new Error("Currency ID must be latin a-z only");
            }
          },
        }
      ),
    };

    delete schema.subType; // Containers lack subtypes unlike most other items

    return schema;
  }

  /**
   * @hidden
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return;
    if (context.recursive === false || context.diff === false) return;

    // Ensure contained item updates adhere to reason
    const items = changed.system.items;
    if (items) {
      for (const [itemId, itemData] of Object.entries(items)) {
        await this._containedItemUpdate(itemId, itemData, items, context);
      }
    }

    if (changed.system.quantity !== undefined) {
      changed.system.quantity = Math.clamp(changed.system.quantity, 0, 1);
    }
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    source = super.migrateData(source);

    // .weightReduction to .weight.reduction.percent
    if (source.weightReduction !== undefined) {
      source.weight ??= {};
      source.weight.reduction ??= {};
      source.weight.reduction.percent ??= source.weightReduction;
    }

    // .basePrice was merged into .price with PF1 v9
    if (source.basePrice !== undefined) {
      source.price ??= source.basePrice;
      source.unidentified ??= {};
      source.unidentified.price ??= source.unidentified?.basePrice;
    }

    return source;
  }

  static migrateParentData(source) {
    if (!source.type || !source._id || !source.system) return;

    if (source.system.inventoryItems?.length) {
      source.flags ??= {};
      source.flags.pf1 ??= {};
      source.flags.pf1.pendingMigration ??= {};
      source.flags.pf1.pendingMigration.inventoryItems ??= source.system.inventoryItems;
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    // Early weight pruning to benefit from physical item pruning of the same
    if (source.weight) {
      if (!source.weight.max) delete source.weight.max;
      if (source.weight.reduction) {
        if (!source.weight.reduction.percent) delete source.weight.reduction.percent;
        if (!source.weight.reduction.value) delete source.weight.reduction.value;
        if (foundry.utils.isEmpty(source.weight.reduction)) delete source.weight.reduction;
      }
    }

    if (source.currency) {
      for (const [type, value] of Object.entries(source.currency)) {
        if (!value) delete source.currency[type];
      }
      if (foundry.utils.isEmpty(source.currency)) delete source.currency;
    }

    if (foundry.utils.isEmpty(source.items)) delete source.items;

    super.pruneData(source);
  }

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.items ??= {};

    this.currency ??= {};

    this.weight.value ??= 0;
    this.weight.max ??= null;
    this.weight.currency = this.getCoinWeight();

    this.weight.reduction ??= {};
    this.weight.reduction.value ??= 0;
    this.weight.reduction.percent ??= 0;
    this.weight.reduction.ratio = (100 - this.weight.reduction.percent) / 100;

    // Set base weight to weight of coins, which can be calculated without knowing contained items
    if (this.weight.reduction.ratio !== 1) this.weight.currency *= this.weight.reduction.ratio;

    // Add persistent items collection on parent document
    if (!("items" in this.parent)) {
      Object.defineProperties(this.parent, {
        items: {
          value: new Collection(),
          writable: false,
          enumerable: false,
        },
      });
    }
  }

  /** @override */
  prepareDerivedData() {
    this._prepareInventory();

    super.prepareDerivedData();
  }

  /**
   * Prepare .items collection for contained items.
   *
   * @private
   */
  _prepareInventory() {
    const items = this.parent.items;

    const excess = new Set(items.keys());

    const actor = this.parent.actor;

    for (const [itemId, itemData] of Object.entries(this._source.items ?? {})) {
      try {
        let item = items.get(itemId);

        if (item) {
          item.updateSource(new Item.implementation(itemData, { strict: false }).toObject(), { recursive: false });
        } else {
          // Guard against corrupt data
          itemData.name ||= "INVALID";
          itemData._id ||= itemId;
          itemData.type ||= "loot";

          // Create false item
          item = new Item.implementation(itemData, { parent: actor, strict: false });
          item.parentItem = this.parent;
          items.set(itemId, item);
        }
        excess.delete(itemId);
      } catch (err) {
        console.error("Error preparing contained item:", { id: itemId, data: itemData }, this);
        throw err;
      }
    }

    // Remove no longer valid items
    for (const id of excess) items.delete(id);
    excess.clear();
  }

  /**
   * Prepare dependent data for contained items.
   *
   * @inheritDoc
   */
  _prepareDependentData() {
    // Update dependant data and resources
    for (const item of this.parent.items) {
      item._prepareDependentData();
    }

    super._prepareDependentData();
  }

  _finalizeData() {
    for (const item of this.parent.items) {
      item._finalizeData();
    }

    super._finalizeData();
  }

  /** @inheritDoc */
  _prepareWeight() {
    super._prepareWeight();

    // Percentile weight reduction
    const weightMult = (100 - (this.weight.reduction?.percent || 0)) / 100;

    const currencyWeight = this.getCoinWeight();
    this.weight.currency = currencyWeight * weightMult;

    // Total unreduced weight of contents
    this.weight.contents = this.parent.items.reduce((total, item) => total + item.system.weight.total, 0);
    this.weight.contents += currencyWeight;

    const reductionFlat = this.weight.reduction?.value ?? 0;
    this.weight.total += Math.max(0, this.weight.contents * weightMult - reductionFlat);

    // Apply quantity
    this.weight.total *= this.quantity || 0;

    this.weight.converted.reduction = pf1.utils.convertWeight(reductionFlat);
    this.weight.converted.contents = pf1.utils.convertWeight(this.weight.contents);
    this.weight.converted.currency = pf1.utils.convertWeight(this.weight.currency);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getValue({ recursive = false, inLowestDenomination = true, ...options } = {}) {
    if (options.single) recursive = false;
    const fullOptions = { recursive, inLowestDenomination, ...options };
    let result = super.getValue(fullOptions);

    if (!recursive) return result;

    // Add item's contained currencies at full value
    result += this.getTotalCurrency({ inLowestDenomination });

    // Add item's content items' values
    for (const item of this.parent.items) {
      result += item.system.getValue(fullOptions);
    }

    return result;
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * Returns the currency this item contains
   *
   * @param {object} [options] - Additional options affecting how the value is returned
   * @param {boolean} [options.inLowestDenomination=true] - Whether to return the value in copper (default), or in gold.
   * @returns {number} The total amount of currency this item contains, in copper pieces
   */
  getTotalCurrency({ inLowestDenomination = true } = {}) {
    const cc = pf1.config.currency;

    let total = 0;
    for (let [unit, value] of Object.entries(this.currency)) {
      value = Math.max(0, value || 0);
      if (value === 0) continue;
      total += value * (cc.rate[unit] || 1);
    }

    return inLowestDenomination ? total : total / cc.standardRate;
  }

  /**
   * @returns {number} Weight of coins on the item.
   * @private
   */
  getCoinWeight() {
    const divisor = game.settings.get("pf1", "coinWeight");

    if (!divisor) return 0;

    let sum = 0;
    for (const coins of Object.values(this.currency)) {
      sum += coins || 0;
    }

    return sum / divisor;
  }

  // CONTAINER INVENTORY HANDLING

  /**
   * Handle contained item CRUD
   *
   * @internal
   * @param {string} itemId - Item ID
   * @param {object|null} itemData - Item's update data
   * @param {object} items - Parent's items update object
   * @param {object} context - Context
   */
  async _containedItemUpdate(itemId, itemData, items, context) {
    // Deletion
    if (itemId.startsWith("-=")) {
      /** @type {ItemPF} */
      const oldItem = this.parent.items.get(itemId.replace(/^-=/, ""));

      if (oldItem) {
        await oldItem._preDelete(context, game.user);
        // TODO: Run pre-delete on everything contained by this
      }
      return;
    }

    /** @type {ItemPF} */
    const oldItem = this.parent.items.get(itemId);

    let diff;
    // Existing contained item
    if (oldItem) {
      await oldItem._preUpdate(itemData, context, game.user);
      diff = oldItem.updateSource(itemData, { dryRun: true, fallback: false });
      // Remove lingering .data if present, the above line prunes this out if done externally
      if ("data" in this.items[itemId]) diff["-=data"] = null;
    }
    // New contained item
    else {
      /** @type {ItemPF} */
      const temp = new Item.implementation(itemData);
      await temp._preCreate(itemData, context, game.user);
      diff = temp.toObject();
    }

    items[itemId] = diff;
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    // Call various document workflows for changed items
    const items = changed.system?.items;
    if (items) {
      for (const [itemId, itemData] of Object.entries(items)) {
        const item = this.parent.items.get(itemId);
        try {
          if (itemId.startsWith("-=")) {
            // TODO: Item reference is no longer available for _onDelete workflow
            // item._onDelete(options, userId);
          } else if (itemData._id) {
            item._onCreate(itemData, context, userId);
          } else {
            item._onUpdate(itemData, context, userId);
          }
        } catch (err) {
          console.error(err, { parent: this.parent, itemId, item });
        }

        // TODO: createDocument, deleteDocument, updateDocument hooks
      }
    }

    super._onUpdate(changed, context, userId);
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  async getChatData(options = {}) {
    const result = await super.getChatData(options);

    const commonProps = result.properties.find((i) => i.id === "common").value;

    const currency = pf1.utils.currency.merge(this.currency, pf1.config.currency.base);

    // Contents value
    const cpValueAll = this.getValue({ recursive: true, inLowestDenomination: true }) ?? 0;
    const cpValueSelf = this.getValue({ recursive: false, inLowestDenomination: true }) ?? 0;
    const cpValue = cpValueAll - cpValueSelf - currency;

    const baseUnit = pf1.config.currency.base;

    commonProps.push(
      // Contents value
      {
        text:
          game.i18n.localize("PF1.Containers.Contents.Value") +
          ": " +
          pf1.utils.currency.format({ [baseUnit]: cpValue }),
      },
      // Currency
      { text: game.i18n.localize("PF1.Currency.Label") + ": " + pf1.utils.currency.format(currency) }
    );

    return result;
  }
}
