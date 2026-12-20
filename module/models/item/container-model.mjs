import * as PF1CONST from "../../const.mjs";
import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * Container item data model
 *
 * Bags, backpacks, chests, etc.
 *
 * @hideconstructor
 */
export class ContainerModel extends PhysicalItemModel {
  /** @type {foundry.utils.Collection<string, pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>>} */
  items = this.items;

  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "container",
    label: "CONFIG.Item.typeLabels.container",
    container: true, // Physically contains other items
    passive: true,
  });

  static LOCALIZATION_PREFIXES = ["PF1.MODELS.Item.container"];

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ action: false }),
      weight: new fields.SchemaField(
        {
          value: new fields.NumberField({ min: 0, ...optional }),
          reduction: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, ...optional }),
              percent: new fields.NumberField({ min: 0, ...optional }),
            },
            { ...optional },
          ),
          max: new fields.NumberField({ min: 0, nullable: true, ...optional }),
        },
        { ...optional },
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
        },
      ),
      quickAccess: new fields.BooleanField({
        required: false,
        initial: undefined,
      }),
    };

    delete schema.subType; // Containers lack subtypes unlike most other items

    return schema;
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if (!changed.system) return;
    if (context.recursive === false || context.diff === false) return;

    if (changed.system.quantity !== undefined) {
      // TODO: Modify datamodel instead?
      changed.system.quantity = Math.clamp(changed.system.quantity, 0, 1);
    }

    // Prevent adding outdated data that results in _pending migration
    // @since PF1 v12
    for (const key of ["items", "inventoryItems"]) {
      if (key in changed.system) {
        delete changed.system[key];
        console.warn("PF1 | Update adding obsolete contained items data prevented");
      }
    }
  }

  _onDelete(context, userId) {
    super._onDelete(context, userId);

    if (game.user.id !== userId) return;

    this._onDeleteRemoveContents();
  }

  /**
   * Remove contents also when the container itself is deleted.
   *
   * @todo
   * - Make this optional.
   *
   * @internal
   */
  async _onDeleteRemoveContents() {
    const container = this.parent;

    const tree = pf1.utils.container.getTreeSync(container);

    const containedIds = new Set();
    async function visitLeaf(leaf) {
      /** @type {pf1.documents.ItemPF} */
      let item = leaf.entry;
      if (!(item instanceof Item)) item = await fromUuid(item.uuid);

      containedIds.add(item.id);

      for (const child of leaf.children) {
        await visitLeaf(child);
      }
    }
    await visitLeaf(tree);

    containedIds.delete(container.id);

    if (containedIds.size === 0) return;

    const sContext = {};
    if (container.actor) sContext.parent = container.actor;
    if (container.pack) sContext.pack = container.pack;

    console.debug("PF1 | Deleting", containedIds.size, "contained items with", container.name);
    Item.deleteDocuments([...containedIds], sContext);
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, options, ...args) {
    source = super.migrateData(source, options, ...args);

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

    // Pre-migrate old style inventory
    // Requires separate hard migration pass
    // v10 and prior array inventory
    const oldItems = source.inventoryItems ?? [];
    // v11 record inventory
    if (source.items && Object.keys(source.items).length) {
      for (const [key, cItemData] of Object.entries(source.items)) {
        cItemData._id = key;
        oldItems.push(cItemData);
      }
    }
    if (oldItems.length) {
      foundry.utils.setProperty(source, "_pending.items", oldItems);
    }

    return source;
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

    if (source.quickAccess !== true) delete source.quickAccess;

    super.pruneData(source);
  }

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    /** @type {foundry.utils.Collection<string, pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>>} */
    this.items = new foundry.utils.Collection();

    this.currency ??= {};

    this.quickAccess ??= false;

    this.weight.value ??= 0;
    this.weight.max ??= null;
    this.weight.currency = this.getCoinWeight();

    Object.defineProperty(this.weight, "converted", {
      get() {
        return {
          value: pf1.utils.convertWeight(this.value),
          one: pf1.utils.convertWeight(this.one),
          total: pf1.utils.convertWeight(this.total),
          contents: pf1.utils.convertWeight(this.contents),
          currency: pf1.utils.convertWeight(this.currency),
        };
      },
    });

    this.weight.reduction ??= {};
    this.weight.reduction.value ??= 0;
    this.weight.reduction.percent ??= 0;
    this.weight.reduction.ratio = (100 - this.weight.reduction.percent) / 100;

    // Set base weight to weight of coins, which can be calculated without knowing contained items
    if (this.weight.reduction.ratio !== 1) this.weight.currency *= this.weight.reduction.ratio;
  }

  /**
   * Prepare dependent data for contained items.
   *
   * @inheritDoc
   */
  _prepareDependentData() {
    // HACK: Container contents are not guaranteed to be ready
    if (!this.parent.actor && !game.ready) return;

    const collection = this.parent.collection;
    const isIndex = collection instanceof foundry.documents.collections.CompendiumCollection;
    const allItems = isIndex ? collection.index : collection;

    // Prepare inventory
    // Must either be on actor or the game in ready state, otherwise there's no guarantees contained items can be handled
    for (const entry of allItems) {
      /** @type {pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>} */
      const item = collection.get(entry._id) ?? entry;
      const container = pf1.documents.ItemPF.getContainer(item, collection);
      if (container?._id !== this.parent.id) continue;

      this.items.set(item._id, item);

      // Update dependant data and resources
      item._prepareDependentData?.();
    }

    // Late super call to prepare contained items before we prep our own weight
    super._prepareDependentData();
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getWeight() {
    if (!Number.isNaN(this.weight.total)) return this.weight;

    super.getWeight();

    // Percentile weight reduction
    this.weight.currency = this.getCoinWeight() * this.weight.reduction.ratio;

    // Total unreduced weight of contents
    let contents = 0;

    for (const item of this.items) {
      if (item instanceof Item && item.isPhysical) {
        contents += item.system.getWeight().total;
      }
    }

    contents += this.weight.currency;
    this.weight.contents = contents;

    const reductionFlat = this.weight.reduction.value;
    this.weight.total += Math.max(0, this.weight.contents * this.weight.reduction.ratio - reductionFlat);

    this.weight.total *= this.quantity;

    return this.weight;
  }

  /** @inheritDoc */
  getValue({ recursive = false, inLowestDenomination = true, ...options } = {}) {
    if (options.single) recursive = false;
    const fullOptions = { recursive, inLowestDenomination: true, ...options };
    let result = super.getValue(fullOptions);

    if (!recursive) return result;

    // Add item's contained currencies at full value
    result += this.getCurrency({ inLowestDenomination: true });

    // Add item's content items' values
    for (const item of this.items) {
      if (item instanceof Item) {
        result += item.system.getValue(fullOptions);
      }
    }

    if (inLowestDenomination)
      return result;

    return result / pf1.config.currency.standardRate;
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * Returns the currency this item contains
   *
   * @param {object} [options] - Additional options affecting how the value is returned
   * @param {boolean} [options.inLowestDenomination=true] - Whether to return the value in copper (default), or in gold.
   * @returns {number} The total amount of currency this item contains, in copper pieces
   */
  getCurrency({ inLowestDenomination = true } = {}) {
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
   * @private
   * @returns {number} Weight of coins on the item.
   */
  getCoinWeight() {
    const divisor = game.settings.get(PF1CONST.SYSTEM_ID, "coinWeight");

    if (!divisor) return 0;

    let sum = 0;
    for (const coins of Object.values(this.currency)) {
      sum += coins || 0;
    }

    return sum / divisor;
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
          _loc("PF1.Containers.Contents.Value")
          + ": "
          + pf1.utils.currency.format({ [baseUnit]: cpValue }),
      },
      // Currency
      { text: _loc("PF1.Currency.Label") + ": " + pf1.utils.currency.format(currency) },
    );

    return result;
  }

  /**
   * Get Contained Items
   *
   * This is reliable way to get contained items as documents instead of what the items collection may have.
   *
   * @experimental
   * @returns {Promise<pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel>[]>}
   */
  async getItems() {
    if (this.items.every((i) => i instanceof Item)) return [...this.items];

    /** @type {pf1.documents.ItemPF[]} */
    const items = await Promise.all(this.items.map((i) => fromUuid(i.uuid)));

    // Reset if this item is in compendium
    if (this.parent.collection instanceof foundry.documents.collections.CompendiumCollection) {
      this.parent.reset();
    }

    return items;
  }

  /**
   * Get Contained Item Document
   *
   * @experimental
   * @param {string} id
   * @returns {Promise<pf1.documents.ItemPF<pf1.models.item.abstract.PhysicalItemModel> | null>} - Item document or null if ID is not within this container.
   */
  async getItem(id) {
    const item = this.items.get(id);
    if (!item) return null;
    if (item instanceof Item) return item;
    return fromUuid(item.uuid);
  }
}
