import { ActionItemModel } from "./action-item-model.mjs";

function getPriceStructure() {
  const fields = foundry.data.fields;

  return new fields.SchemaField({
    base: new fields.NumberField({ min: 0, required: false, initial: 0 }),
    unit: new fields.StringField({ required: false, blank: false, initial: () => pf1.config.currency.standard }),
  });
}

/**
 * Abstract model for physical items.
 *
 * @hideconstructor
 */
export class PhysicalItemModel extends ActionItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    isPhysical: true,
    activeState: "equipped",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema(initialData) {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(initialData),
      // Durability
      hp: new fields.SchemaField(
        {
          offset: new fields.NumberField({ integer: true, max: 0, ...optional }),
          base: new fields.NumberField({ integer: true, min: 0, ...optional }),
        },
        { ...optional },
      ),
      broken: new fields.BooleanField({ ...optional }),
      hardness: new fields.NumberField({ integer: true, min: 0, ...optional }),
      //  Physical qualities
      quantity: new fields.NumberField({ integer: true, min: 0, nullable: false, initial: 1, required: false }),
      weight: new fields.SchemaField(
        {
          value: new fields.NumberField({ min: 0 }, { ...optional }),
        },
        { ...optional },
      ),
      price: getPriceStructure(),
      size: new fields.StringField({ blank: false, ...optional }),
      resizing: new fields.BooleanField({ ...optional }),
      // Status
      equipped: new fields.BooleanField({ ...optional }),
      carried: new fields.BooleanField({ ...optional }),
      // Magical, supernatural & technological qualities
      timeworn: new fields.BooleanField({ ...optional }),
      artifact: new fields.BooleanField({ ...optional }),
      technology: new fields.BooleanField({ ...optional }),
      cursed: new fields.BooleanField({ ...optional }),
      identified: new fields.BooleanField({ ...optional }),
      unidentified: new fields.SchemaField(
        {
          price: getPriceStructure(),
          name: new fields.StringField({ ...optional }),
        },
        { ...optional },
      ),
      cl: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
      aura: new fields.SchemaField(
        {
          custom: new fields.BooleanField({ ...optional }),
          school: new fields.StringField({ ...optional }),
        },
        { ...optional },
      ),
      // Construction, alchemical recipe, etc.
      creation: new fields.SchemaField(
        {
          dc: new fields.NumberField({ integer: true, ...optional, min: 0 }),
          cost: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0 }),
              unit: new fields.StringField({ blank: false }),
            },
            { ...optional },
          ),
          description: new fields.HTMLField({ ...optional }),
          // TODO: Time, Tools, and others...
        },
        { ...optional },
      ),
    };

    schema.description.extendFields({
      unidentified: new fields.HTMLField({ ...optional }),
    });

    return schema;
  }

  /**
   * @override
   * @hidden
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    const extraData = {};

    const actor = this.parent.actor;

    // Items for NPCs should be unidentified by default if unknown
    if (
      data.system?.identified === undefined
      && actor // Has actor, ignore otherwise
      && actor.type !== "character" // Any NPCs
      && !actor.hasPlayerOwner // Player owned actors ignore this
    ) {
      extraData.identified = false;
    }

    // No HP defined, old or new
    if (data.system?.hp?.base === undefined && data.system?.hp?.max === undefined) {
      extraData["hp.base"] = 10;
    }

    if (!foundry.utils.isEmpty(extraData)) {
      this.updateSource(extraData);
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} data - Creation data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onCreate(data, context, userId) {
    super._onCreate(data, context, userId);

    if (game.user.id !== userId) return;

    const isMigration = context.pf1?.action === "migration";
    if (isMigration) return;

    // Simulate equipping items    {
    if (this.equipped === true) {
      this.parent._executeScriptCalls("equip", { equipped: true });
    }

    // Quantity change
    const quantity = this.quantity;
    if (quantity > 0) {
      this.parent._executeScriptCalls("changeQuantity", { quantity: { previous: 0, new: quantity } });
    }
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

    const isMigration = context.pf1?.action === "migration";

    if (game.user.id === userId && !isMigration) {
      // Call 'equip' script calls
      const equipped = changed.system?.equipped;
      if (equipped !== undefined) {
        this.parent._executeScriptCalls("equip", { equipped });
      }

      const oldQuantity = context.pf1?.item?.[this.parent.id]?.quantity;
      if (oldQuantity !== undefined && oldQuantity !== this.quantity) {
        const quantity = {
          previous: oldQuantity,
          new: this.quantity,
        };

        this.parent._executeScriptCalls("changeQuantity", { quantity });
      }
    }

    pf1.utils.container.refresh(this.parent, context);

    // Refresh prior container
    // This likely behaves badly with mass updates
    if (context.pf1?.priorContainer) {
      this.parent.collection
        .get(context.pf1.priorContainer)
        ?.render?.();
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    if (game.user.id === userId) {
      if (this.equipped === true) {
        this.parent._executeScriptCalls("equip", { equipped: false });
      }

      if (this.quantity > 0) {
        this.parent._executeScriptCalls("changeQuantity", { quantity: { previous: this.quantity, new: 0 } });
      }
    }

    pf1.utils.container.refresh(this.parent, context);
  }

  /** @inheritDoc */
  _activeStateChange(changed) {
    return changed.system?.equipped;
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

    if (context.diff === false || context.recursive === false) return;
    if (context.pf1?.action === "migration") return;

    if (changed.flags?.pf1?.container) {
      const oldContainer = this.parent.flags.pf1?.container;
      if (oldContainer) {
        foundry.utils.setProperty(context, "pf1.priorContainer", oldContainer);
      }
    }

    if (!changed.system) return;

    if (changed.system.quantity) {
      if (changed.system.quantity !== this.quantity) {
        foundry.utils.setProperty(context, `pf1.item.${this.parent.id}.quantity`, this.quantity);
      }
    }

    // Convert .hp.value into .hp.offset
    const hp = changed.system?.hp;
    if (typeof hp?.value === "number") {
      const max = this.hp?.max ?? 0;
      hp.offset = hp.value - max;
    }

    await this._resetChargesOnQuantityUpdate(changed);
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
    if (!("uses" in this.schema.fields)) return;

    // Don't care if charges are linked
    if (this.parent.links.charges) return;

    // Only if quantity changed
    const newQuantity = changed.system.quantity;
    if (newQuantity === undefined) return;
    // Don't touch if quantity is increased or remains the same
    if ((newQuantity || 0) >= this.quantity) return;

    // Avoid overwriting value if the update is modifying it.
    if (changed.system.uses?.value !== undefined) return;

    if (this.uses.per && this.uses.value === 0 && this.uses.max > 0) {
      const update = await this.recharge({ period: "any", commit: false });
      if (update) {
        changed.system.uses ??= {};
        changed.system.uses.value = update.system.uses.value;
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    source = super.migrateData(source, ...args);

    // absolute hp to offset
    // Since 2024-10-30
    if (source.hp) {
      if (source.hp.max > 0) {
        // Max to derived
        source.hp.base ??= source.hp.max;
        // Health to offset
        if (source.hp.value) {
          source.hp.offset ??= source.hp.value - source.hp.max;
        }
      }
    }

    // Migrate .weight number to .weight.value
    const baseWeight = source.baseWeight,
      weight = source.weight;
    if (weight !== undefined) {
      if (Number.isFinite(weight)) {
        source.weight = {};
        source.weight.value = weight;
      }
      else if (weight == null || typeof weight !== "object") {
        // Convert any other values to just 0 weight, e.g. null
        source.weight = {};
        source.weight.value = 0;
      }
    }

    // If baseWeight exists and looks reasonable, use it for base weight instead
    // .baseWeight was briefly introduced in 0.81
    if (baseWeight !== undefined) {
      if (Number.isFinite(baseWeight) && baseWeight > 0) {
        source.weight ??= {};
        source.weight.value ??= baseWeight;
      }
    }

    if (source.material) {
      const addon = source.material.addon;
      // Convert record to array
      if (addon && !Array.isArray(source.material.addon)) {
        source.material.addon = Object.entries(addon)
          .filter(([_, chosen]) => chosen)
          .map(([key]) => key);
      }
    }

    // price -> price.base
    // Can not do unit conversion in case custom currencies are used.
    // @since PF1 vNEXT
    if (typeof source.price === "number") {
      source.price = { base: source.price };
      foundry.utils.setProperty(source, "_pending.price.id", source.price.base);
    }
    // unidentified.price -> unidentified.price.base
    if (typeof source.unidentified?.price === "number") {
      source.unidentified.price = { base: source.unidentified.price };
      foundry.utils.setProperty(source, "_pending.price.unid", source.unidentified.price);
    }

    return source;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.price) {
      if (!(source.price.base > 0)) {
        delete source.price;
      }
    }

    if (source.aura) {
      if (!source.aura.custom) delete source.aura.custom;
      if (!source.aura.school) delete source.aura.school;
      if (foundry.utils.isEmpty(source.aura)) delete source.aura;
    }

    if (!source.artifact) delete source.artifact;
    if (!source.timeworn) delete source.timeworn;
    if (!source.technology) delete source.technology;
    if (!source.cursed) delete source.cursed;
    if (!source.broken) delete source.broken;

    if (source.equipped) delete source.equipped;
    if (source.carried) delete source.carried;

    if (source.identified) delete source.identified;
    if (!source.size || source.size === "med") delete source.size;
    if (!source.resizing) delete source.resizing;
    if (!source.hardness) delete source.hardness;

    if (!source.cl) delete source.cl;

    if (source.description) {
      if (!source.description.instructions) delete source.description.instructions;
      if (!source.description.unidentified) delete source.description.unidentified;
    }

    if (source.unidentified) {
      if (!source.unidentified.name) delete source.unidentified.name;
      if (!(source.unidentified.price?.base > 0)) {
        delete source.unidentified.price;
      }
      if (foundry.utils.isEmpty(source.unidentified)) delete source.unidentified;
    }

    if (source.hp) {
      if (foundry.utils.isEmpty(source.hp)) delete source.hp;
    }

    if (source.weight) {
      if (!source.weight.value) delete source.weight.value;

      if (foundry.utils.isEmpty(source.weight)) delete source.weight;
    }

    if (source.creation) {
      if (source.creation.dc === null) delete source.creation.dc;
      if (!source.creation.description?.length) delete source.creation.description;
      if (source.creation.cost) {
        if (!source.creation.cost.value) {
          delete source.creation.cost;
        }
      }
      if (foundry.utils.isEmpty(source.creation)) delete source.creation;
    }

    super.pruneData(source);
  }

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.identified ??= true;

    // Set visible name
    if (!this.showIdentified) {
      this.parent.name = this.unidentified?.name || this.parent._source.name;
    }

    this.quantity ??= 1; // TODO: Set actual initial value to 1

    this.size ??= "med";
    this.resizing ??= false;

    this.timeworn ??= false;
    this.artifact ??= false;
    this.technology ??= false;
    this.cursed ??= false;

    this.price.base ??= 0;
    this.price.unit ||= pf1.config.currency.standard;

    this.unidentified ??= {};
    this.unidentified.price ??= {};
    this.unidentified.price.base ??= 0;
    this.unidentified.price.unit ||= pf1.config.currency.standard;
    this.unidentified.name ||= this.parent.name;

    this.equipped ??= true;
    this.carried ??= true;

    this.cl ??= null;
    this.aura ??= {};
    this.aura.custom ??= false;

    this.weight ??= {};
    this.weight.value ??= 0;
    this.weight.total = NaN;

    Object.defineProperty(this.weight, "converted", {
      get() {
        return {
          value: pf1.utils.convertWeight(this.value),
          one: pf1.utils.convertWeight(this.one),
          total: pf1.utils.convertWeight(this.total),
        };
      },
      configurable: true, // Containers need to add info
    });

    this.description.unidentified ??= "";

    this.broken ??= false;
    this.hardness ??= 0;

    this.creation ??= {};
    this.creation.cost ??= {};
    this.creation.cost.unit ||= pf1.config.currency.standard;
    if (this.cl > 0) {
      // TODO: Allow this default DC (CL+5) to be configured by modules
      this.creation.dc ??= this.cl + 5;
    }

    this.prepareDurability();
  }

  /**
   * Prepare hardness and hit points
   *
   * @internal
   */
  prepareDurability() {
    const enh = this.enh || this.armor?.enh || 0;
    const hardness = this._source.hardness || 0;

    this.hardness = {
      base: hardness,
      total: hardness + pf1.config.itemEnhancementMods.hardness * enh,
    };

    // Establish HP structure
    this.hp ??= {};
    this.hp.base ??= 10;
    this.hp.max ??= this.hp.base;
    this.hp.offset ||= 0;
    this.hp.max = this._sizeAdjustedHealth() + pf1.config.itemEnhancementMods.hp * enh;
    this.hp.value = Math.max(0, this.hp.max + this.hp.offset);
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
    /** @type {number} */
    const base = this.hp.base;
    const index = pf1.utils.Size.getIndex(this.size || "med") ?? 4;

    const delta = index - 4; // Steps from medium in either direction
    const adjusted = base * 2 ** delta; // Doubles or halves the HP

    // Ensure adjustment results in at least 1 HP.
    return Math.max(1, Math.floor(adjusted));
  }

  prepareDerivedData() {
    super.prepareDerivedData();

    // Physical items
    if (this.showIdentified === false) {
      // Set unidentified description for players
      this.description.value = this.description.unidentified;
    }
  }

  _prepareDependentData() {
    super._prepareDependentData();

    this.getWeight();
  }

  // ACTIVE STATE MANAGEMENT

  /**
   *  @inheritDoc
   * @remarks
   * - Considers destroyed state, lacking quantity, and equipped status.
   */
  get isActive() {
    if (this.parent.inContainer) return false;
    if (this.quantity === 0) return false;
    if (this.isDestroyed) return false;
    return this.equipped === true;
  }

  /**
   * Is the item destroyed?
   *
   * @type {boolean}
   */
  get isDestroyed() {
    return this.hp.value <= 0;
  }

  /**
   * Determines if the item is equipped.
   *
   * @inheritDoc
   */
  get activeState() {
    return this.equipped;
  }

  /** @inheritDoc */
  async setActive(active, context) {
    return this.parent.update({ "system.equipped": active }, context);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  async addCharges(value = 0) {
    if (value === 0) return;

    // Add own charges
    if (this.isSingleUse) {
      return this.parent.update({ "system.quantity": this.quantity + value });
    }
    else {
      if ("uses" in this.schema.fields) {
        return this.parent.update({ "system.uses.value": this.uses.value + value });
      }
    }
  }

  /**
   * @inheritDoc
   * @remarks
   * - Identified state is the only thing that can alter the result.
   */
  getName(asPlayer = false) {
    if (asPlayer && game.user.isGM) {
      if (this.identified === false) return this.unidentified.name || this.parent.name;
    }
    return this.parent.name;
  }

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);

    // Convert size string to number
    result.item.size = pf1.utils.Size.getIndex(this.size);

    // Overwrite broken state
    result.item.broken = this.isBroken;

    // Set aura strength
    result.item.auraStrength = this.auraStrength;
    result.item.cl = this.effectiveCL;

    // Resize item
    if (this.resizing && result.size !== undefined) {
      result.item.size = result.size;
    }

    // Add caster level
    // TODO: Replace with associated class level if higher?
    result.cl = this.cl;

    return result;
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * Returns the displayed value of an item according to multiple options
   *
   * @param {object} [options] - Various optional parameters affecting value calculations
   * @param {boolean} [options.recursive=true] - Whether the value of contained items should be included
   * @param {boolean} [options.inLowestDenomination=false] - Whether the value should be returned in the lowest denomination. Standard denomination otherwise.
   * @param {boolean} [options.forceUnidentified=false] - Override whether the value should use the unidentified price
   * @param {boolean} [options.single=false] - Return value of singular item instead of the actual stack. Disables recursive option.
   * @param {boolean} [options.identical=false] - Treat all items in stack as identical (same number of charges).
   * @param {boolean} [options.maximized=false] - Pretend as if the items were fresh  (full charges)
   * @param {boolean} [options.base] - Return only base value. This forces single & maximized to true.
   * @param {null | "resale"} [options.type] - Type of value to return. Default is full value if not specified.
   * @throws {Error} - On invalid type.
   * @returns {number} The item's value
   */
  getValue({
    recursive = true, // Not used by all types, so unused in this base implementation
    inLowestDenomination = true,
    forceUnidentified = false,
    single = false,
    identical = false,
    maximized = false,
    base = false,
    type,
  } = {}) {
    // Base value always returns it for single entity with max charges (a single fresh item)
    if (base) {
      single = true;
      maximized = true;
    }

    const standardUnit = pf1.config.currency.standard;

    const hasFiniteCharges = this.hasFiniteCharges;
    const maxChargesValue = hasFiniteCharges ? this.maxCharges : 0;
    const remainingCharges = hasFiniteCharges ? (maximized ? maxChargesValue : this.charges) : 0;

    const getActualValue = (identified = true, maxCharges = false) => {
      let { unit, base: baseValue } = identified ? this.price : this.unidentified.price;
      baseValue = pf1.utils.currency.merge({ [unit || standardUnit]: baseValue || 0 });

      // Add charge price
      if (identified && hasFiniteCharges) {
        let charges = maxCharges ? maxChargesValue : remainingCharges;
        if (!Number.isFinite(charges) || charges < 0) charges = 0;
        const chargeCost = this.uses?.pricePerUse ?? 0;
        if (chargeCost) {
          baseValue += chargeCost * pf1.config.currency.standardRate * charges;
        }
      }

      if (base) return baseValue;

      // Get price components
      const parts = this.getPriceComponents({
        base: baseValue,
        identified,
        depleted: hasFiniteCharges && remainingCharges === 0,
      });

      let value = 0;
      for (const part of parts) {
        // TODO
        switch (part.type) {
          case "flat":
            value += part.value;
            break;
          case "mult":
            value *= part.value;
            break;
        }
      }

      return value;
    };

    // Increase value by quantity
    const isIdentified = forceUnidentified ? false : this.showIdentified;
    const quantity = single ? 1 : this.quantity || 0;
    let result = getActualValue(isIdentified);
    if (quantity > 1) {
      // If charged item, add rest of the stack as if they had full charges
      if (hasFiniteCharges && identical !== true) result += getActualValue(isIdentified, true) * (quantity - 1);
      // Otherwise just multiply
      else result *= quantity;
    }

    // Modify value by value type
    switch (type) {
      case "resale": {
        const ratios = pf1.config.saleRatios;
        const typed = ratios[this.type];
        const ratio = typed?.[this.subType] ?? typed?.default ?? ratios.default ?? 1;
        result *= ratio;
        break;
      }
      case undefined:
        break;
      default:
        throw new Error(`Invalid value type "${type}"`);
    }

    if (inLowestDenomination) return result;
    return result / pf1.config.currency.standardRate;
  }

  /**
   * Get price components
   *
   * @experimental
   * @protected
   * @param {object} options
   * @param {number} options.base - Base value
   * @param {boolean} options.identified
   * @param {boolean} options.depleted
   * @returns {Array<PriceComponent>} - Components in order
   */
  getPriceComponents({ base, identified = false, depleted = false } = {}) {
    const parts = [
      {
        id: "base",
        label: "PF1.Base", // TODO: i18n
        type: "flat",
        value: base,
      },
    ];

    // Modifications
    // TODO: Move magical qualities to end of the part list
    if (this.mods) {
      for (const [modId, mod] of Object.entries(this.mods)) {
        if (mod.constructor.metadata.identify && identified === false) continue;

        if (mod.price?.value) {
          parts.push({
            id: `mod-${modId}`,
            label: mod.name,
            type: "flat",
            value: pf1.utils.currency.merge({ [mod.price.unit]: mod.price.value }),
          });
        }
      }
    }

    // Size multiplier
    const sizeMult = this.getSizeCostMultiplier();
    if (sizeMult !== 1) {
      parts.push({
        id: "size",
        label: "PF1.Size", // TODO: i18n
        type: "mult",
        value: sizeMult,
      });
    }

    const material = pf1.registry.materials.get(this.normalMaterial);
    const mprice = material?.getPrice(this.parent);

    if (identified && material) {
      // Price multiplier from material must be done before masterwork component
      if (mprice.multiplier !== 1) {
        parts.push({
          id: "material.mult",
          label: material.name,
          detail: "PF1.Multiplier", // TODO: i18n
          type: "mult",
          value: mprice.multiplier,
        });
      }
    }

    // Mastework cost
    if (this.masterwork) {
      // Included with material (only if identified)
      if (identified && material?.price.masterwork) {
        parts.push({
          id: "masterwork",
          label: "PF1.Masterwork", // TODO: i18n
          type: "builtIn",
        });
      }
      // Normal
      else {
        parts.push({
          id: "masterwork",
          label: "PF1.Masterwork", // TODO: i18n
          type: "flat",
          value: this.getMasterworkCost(),
        });
      }
    }

    const enh = this.getEnhancement();

    if (identified) {
      // Material
      // TODO: Addons
      if (material) {
        // All material info is in gold
        const sRate = pf1.config.currency.standardRate;

        if (mprice.flat) {
          parts.push({
            id: "material.cost",
            label: material.name,
            detail: "PF1.Cost",
            type: "flat",
            value: mprice.flat * sRate,
          });
        }
        else if (mprice.perPound) {
          const wt = this.getWeight();

          parts.push({
            id: "material.perPound",
            label: material.name,
            detail: "PF1.PerPound", // TODO: i18n
            type: "flat",
            value: wt.total * (mprice.perPound * sRate),
          });
        }
        if (mprice.enhancement && enh.total > 0) {
          parts.push({
            id: "material.enh",
            label: material.name,
            detail: "PF1.Enhancement.Label", // TODO: i18n
            type: "flat",
            value: mprice.enhancement * sRate,
          });
        }
      }

      if (enh.total > 0) {
        const enhCost = this.getEnhancementCost(enh.total);
        parts.push({
          id: "enh",
          label: "PF1.Enhancement.Label",
          detail: `+${enh.total}`,
          type: "flat",
          value: enhCost,
        });
      }

      const addons = [...this.addonMaterial].map((m) => pf1.registry.materials.get(m));
      for (const addon of addons) {
        const amprice = addon?.getPrice(this.parent);
        // TODO: Multiplier, masterwork, perPound, etc. handling for homebrew support?
        if (amprice?.flat) {
          parts.push({
            id: "material.addon",
            label: addon.name,
            type: "flat",
            value: amprice.flat,
          });
        }
      }
    }

    // Other cost multipliers that affect everything
    if (this.isBroken) {
      parts.push({
        id: "broken",
        label: "PF1.Broken",
        type: "mult",
        value: pf1.config.costMultipliers.broken,
      });
    }
    if (this.timeworn) {
      if (depleted) {
        parts.push({
          id: "timeworn.depleted",
          label: "PF1.TimewornDepleted",
          type: "mult",
          value: pf1.config.costMultipliers.depleted,
        });
      }
      else {
        parts.push({
          id: "timeworn",
          label: "PF1.Timeworn",
          type: "mult",
          value: pf1.config.costMultipliers.timeworn,
        });
      }
    }

    return parts;
  }

  /**
   * Get total enhancement cost for given bonus
   *
   * @experimental
   * @abstract
   * @protected
   * @param {number} bonus
   * @param {boolean} additive - Is the bonus additive to existing?
   * @returns {number} - Cost in lowest denomination
   */
  getEnhancementCost(bonus, additive = false) {
    return 0;
  }

  /**
   * Get Component Enhancement Modifier
   *
   * Adjustment to virtual enhancement bonus for determining cost.
   *
   * Called by {@link getEnhancement} and {@link getEnhancementCost}
   *
   * @experimental
   * @internal
   * @returns {number}
   */
  _getComponentEnhancementMod() {
    let enhMod = 0;

    if (this.mods) {
      for (const mod of Object.values(this.mods)) {
        if (mod.price?.enh) {
          enhMod += mod.price.enh;
        }
      }
    }

    return enhMod;
  }

  /**
   * Get value of masterwork component
   *
   * @todo - Turn masterwork toggle into a true component
   * @experimental
   * @protected
   * @returns {number} - Cost in lowest denomination
   */
  getMasterworkCost() {
    const mw = pf1.config.masterwork.cost;
    const mwType = mw[this.parent.type];
    const mwCost = mwType[this.subType] ?? mwType.default ?? mw.default ?? 0;
    return mwCost * pf1.config.currency.standardRate;
  }

  /**
   * Get Enhancement details
   *
   * @experimental
   * @abstract
   * @protected
   * @returns {EnhancementInfo}
   */
  getEnhancement() {
    return {
      bonus: 0,
      virtual: 0,
      total: 0,
    };
  }

  /** @inheritDoc */
  adjustContained() {
    this.carried = true;

    // Auto-unequip
    if (this.canEquip === false) this.equipped = false;
  }

  // GETTER OVERRIDES

  /**
   * @inheritDoc
   * @remarks
   * - Checks if the item is equipped and has quantity.
   */
  get canUse() {
    return this.activeState && this.quantity > 0;
  }

  // MODEL SPECIFIC GETTERS

  /**
   * Broken state
   *
   * Tests both explicit broken override and current health.
   *
   * @type {boolean}
   */
  get isBroken() {
    if (this.broken) return true;

    const hpMax = this.hp.max;
    if (hpMax > 0) {
      const hpCur = this.hp.value;
      const brokenThreshold = Math.floor(hpMax / 2);
      return hpCur <= brokenThreshold;
    }

    return false;
  }

  /**
   * Effective caster level of this item.
   *
   * @type {number}
   */
  get effectiveCL() {
    return this.cl || 0;
  }

  /**
   * The default spell school of this items aura, if any
   *
   * @type {string | null}
   */
  get defaultSchool() {
    return null;
  }

  /**
   * Can equip currently?
   *
   * @type {boolean}
   */
  get canEquip() {
    if (this.parent.inContainer) return false;
    if (this.parent.actor?.system.constructor.metadata?.container === true) return false;
    return true;
  }

  /**
   * Should current user see identified info
   *
   * @type {boolean}
   */
  get showIdentified() {
    return this.identified === true || game.user.isGM;
  }

  // WEIGHT AND COST MODIFIERS

  /**
   * Total Weight
   *
   * @category User
   * @returns {WeightInfo}
   */
  getWeight() {
    if (!Number.isNaN(this.weight.total)) return this.weight;

    this.weight.total = 0;

    // Adjust base weight
    // Altering weight.value directly will corrupt the weight
    this.weight.one = this.weight.value * this.getWeightMultiplier();

    const wcs = this.getWeightComponents();
    let mult = 1,
      perPound = 0;
    for (const wc of wcs) {
      switch (wc.type) {
        case "mult":
          mult *= wc.value;
          break;
        case "flat":
          perPound += wc.value;
          break;
      }
    }

    this.weight.one *= mult;
    this.weight.one += perPound;

    // Add in case child models did something
    this.weight.total += this.weight.one * this.quantity;

    return this.weight;
  }

  /**
   * Apply Material Weight
   *
   * @experimental
   * @internal
   * @returns {Array<WeightComponent>}
   */
  getWeightComponents() {
    const parts = [];

    // Components
    if (this.mods) {
      for (const [modId, mod] of Object.entries(this.mods)) {
        if (mod.weight) {
          parts.push({
            id: `component-${modId}`,
            label: mod.name,
            type: "flat",
            value: mod.weight,
          });
        }
      }
    }

    const m = pf1.registry.materials.get(this.normalMaterial);

    const base = Math.floor(this.weight.one);

    if (m && base) {
      if (m.weight.multiplier !== 1) {
        parts.push({
          label: m.name,
          type: "mult",
          value: m.weight.multiplier,
        });
      }

      const addons = [...this.addonMaterial].map((m) => pf1.registry.materials.get(m));
      for (const addon of addons) {
        if (addon) {
          if (addon.weight.multiplier !== 1) {
            parts.push({
              label: addon.name,
              type: "mult",
              value: addon.weight.multiplier,
            });
          }

          if (addon.weight.bonusPerPound) {
            parts.push({
              label: addon.name,
              type: "flat",
              value: base * addon.weight.bonusPerPound,
            });
          }
        }
      }

      if (m.weight.bonusPerPound) {
        parts.push({
          label: m.name,
          type: "flat",
          value: base * m.weight.bonusPerPound,
        });
      }
    }

    return parts;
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
    const actorSizeValue = this.parent?.actor?.system.traits?.size?.value;
    const actorSize = pf1.utils.Size.getKey(actorSizeValue);
    const itemSize = this.size;
    const size = this.resizing ? actorSize || itemSize : itemSize;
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
  getSizeCostMultiplier() {
    return 1;
  }

  /**
   * Called by {@link getSizeCostMultiplier}
   *
   * @internal
   * @returns {number}
   */
  _getArmorCostMultiplier() {
    // Scale weight for weapons, armor and shields
    const itemSize = this.size;
    const tables = pf1.config.armorCost;
    const forNonHumanoid = this.nonhumanoid === true;
    const forHumanoid = !forNonHumanoid;
    const costTable = forHumanoid ? tables.humanoid : tables.nonhumanoid;
    const mult = costTable[itemSize];
    return mult ?? 1;
  }

  /** @inheritDoc */
  static get isPhysical() {
    return true;
  }

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    labels.broken = this.isBroken;

    // Equipped label
    const checkYes = '<i class="fa-solid fa-check"></i>';
    const checkNo = '<i class="fa-solid fa-times"></i>';
    const checkDisabled = '<i class="fa-solid fa-dash"></i>';

    labels.equipped = "";
    if (!this.quantity) labels.equipped = checkDisabled;
    else if (this.equipped === true) labels.equipped = checkYes;
    else labels.equipped = checkNo;

    // Carried label
    labels.carried = "";
    if (!this.quantity) labels.carried = checkDisabled;
    else if (this.carried === true) labels.carried = checkYes;
    else labels.carried = checkNo;

    // Identified label
    labels.identified = "";
    if (this.identified === true) labels.identified = checkYes;
    else labels.identified = checkNo;
  }

  /** @inheritDoc */
  async getDescription({ body = true, identified = false, placeholder = true, container = true } = {}) {
    let bodyContent = "";

    if (body) {
      bodyContent = identified ? this.description.value : this.description.unidentified;
      if (!bodyContent?.length && placeholder) {
        const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }

      if (container) {
        const elem = document.createElement("section");
        elem.classList.add(
          "description-body",
          identified ? "identified-info" : "public-info",
        );
        elem.innerHTML = bodyContent;

        bodyContent = elem.outerHTML;
      }
    }

    return bodyContent;
  }

  /** @inheritDoc */
  async getChatData(options) {
    const result = await super.getChatData(options);

    if (this.isBroken) {
      const commonTags = result.properties.find((p) => p.id === "common");
      commonTags.value.push({ text: _loc("PF1.Broken") });
    }

    return result;
  }

  /**
   * Generate cacheable data for compendium browser
   *
   * @returns {object}
   */
  _getCompendiumCache() {
    const price = this.getValue();

    const unit = this.price.unit || pf1.config.currency.standard;
    const basePrice = pf1.utils.currency.merge({ [unit]: this.price.base });

    // Remove price cache if it can be determined from base
    if (basePrice == price) return null;

    if (Number.isNaN(price)) {
      console.error("Failed to retrieve item price for caching:\nName: %s\nUUID: %s\n", this.parent.name, this.parent.uuid, this.parent);
      return null;
    }

    return {
      price,
      // weight: this.getWeight().one,
    };
  }
}
