import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { PreparedModel } from "@models/abstract/prepared-model.mjs";
import { IDField } from "@datafields/id-field.mjs";

import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";

import { FormulaField } from "@datafields/formula-field.mjs";

/**
 * Conditional modifier bundle.
 *
 * @hideconstructor
 * @extends foundry.abstract.DataModel<ConditionalData>
 */
export class ItemConditional extends ReplaceableSourceMixin(CompactingMixin(PreparedModel)) {
  /**
   * Metadata mimicking Foundry documents
   *
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    name: "Conditional",
    label: "Conditional", // TODO: i18n
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      _id: new IDField(),
      name: new fields.StringField(),
      default: new fields.BooleanField({ required: false, initial: undefined }),
      modifiers: new fields.ArrayField(new fields.EmbeddedDataField(ItemConditionalModifier)),
    };
  }

  /**
   * Retrieve UUID
   *
   * Relies on {@link pf1.component.Action.getEmbeddedDocument | Action#getEmbeddedDocument()} to function with fromUuid() and similar functions.
   *
   * @category Document
   * @type {string}
   */
  get uuid() {
    return this.parent.uuid + `.${this.constructor.metadata.name}.${this.id}`;
  }

  /**
   * For supporting modifiers in fromUuid()
   *
   * Synced with Foundry v12.331
   *
   * @override
   * @hidden
   * @param {string} embeddedName
   * @param {string} id
   * @param {object} options
   * @returns {pf1.components.ItemConditionalModifier|undefined}
   */
  getEmbeddedDocument(embeddedName, id, options = {}) {
    let result;
    switch (embeddedName) {
      case "Modifier":
        result = this.modifiers?.get(id);
        break;
    }

    if (options.strict) throw new Error(`${embeddedName} id [${id}] does not exist in ${this.uuid}`);

    return result;
  }

  /**
   * @override
   * @hidden
   */
  _configure(options) {
    super._configure(options);

    // Following prevent these definitions being lost on model reset()
    Object.defineProperties(this, {
      // Modifiers collection cache to avoid conflicts with stored array
      _modifiers: {
        value: new Collection(),
        writable: false,
        enumerable: false,
      },
    });
  }

  /**
   * @category Document
   * @internal
   */
  prepareData() {
    this.default ??= false;

    this._prepareModifiers();
  }

  /**
   * @category Document
   * @internal
   */
  _prepareModifiers() {
    /** @type {Collection<ItemConditionalModifier>} */
    const collection = this._modifiers;
    const prior = new Collection(collection.entries());
    collection.clear(); // TODO: Remove specific entries after the loop instead of full clear here

    // HACK: this causes modifier datamodels to be re-initialized
    // It would be better for the system if we didn't make this persistent reference guarantee
    for (const mod of this.modifiers) {
      let modifier;
      if (prior && prior.has(mod.id)) {
        modifier = prior.get(mod.id);
        if (mod !== modifier) modifier.replaceSource(mod._source);
      } else {
        modifier = mod;
      }

      collection.set(modifier.id, modifier);
    }

    this.modifiers = collection;
  }

  /**
   * Create new conditional
   *
   * @category Document
   * @param {ConditionalData | ConditionalData[]} data - Data to create conditional(s) from.
   * @param {object} context - Context data
   * @param {Action} context.parent Parent action to add the conditional to.
   * @throws {Error} - If no valid parent is defined.
   * @returns {Proimise<ItemConditional[]>} - Created conditionals
   */
  static async create(data, context = {}) {
    const { parent } = context;

    if (!(parent instanceof pf1.components.Action))
      throw new Error("Can not create conditionals without parent Action");

    if (!Array.isArray(data)) data = [data];

    // Prepare data
    data = data.map((dataObj) => new this(dataObj).toObject());
    const conditionals = parent.toObject().conditionals || [];
    conditionals.push(...data);

    // Update parent
    await parent.update({ conditionals });

    // Return results
    return data.map((o) => parent.conditionals.get(o._id));
  }

  /**
   * @type {string}
   * @category Document
   */
  get id() {
    return this._id;
  }

  /**
   * Update conditional
   *
   * @category Document
   * @param {object} updateData
   * @param {object} options
   */
  async update(updateData, options = {}) {
    if (options.dryRun) return this.updateSource(updateData, { dryRun: true });

    // Check if anything changed
    const diff = this._getDiff(updateData, { dryRun: true });
    if (foundry.utils.isEmpty(diff)) return;

    // Create update
    const newData = new ItemConditional(this.toObject());
    newData.updateSource(diff);

    // Replace data in array
    const conditionals = this.parent.conditionals.map((t) => t.toObject());
    conditionals.findSplice((c) => c._id === this.id, newData.toObject());

    // Commit update
    await this.parent.update({ conditionals });
  }

  /**
   * Delete conditional
   *
   * @category Document
   */
  async delete() {
    const conditionals = this.parent.conditionals.map((c) => c.toObject());
    conditionals.findSplice((c) => c._id === this.id);
    return this.parent.update({ conditionals });
  }

  /**
   * Gets deeply tested diff
   *
   * Used by {@link Action#update()} to determine if actual update is necessary.
   *
   * @internal
   * @hidden
   * @param {object} data
   * @returns {object}
   */
  _getDiff(data) {
    const diff = this.updateSource(data, { dryRun: true });

    // Check if modifiers actually changed
    if (diff.modifiers && diff.modifiers.length === this.modifiers.size) {
      let changed = false;

      for (const m of diff.modifiers) {
        const mod = this.modifiers.get(m._id);
        if (!mod) {
          changed = true;
          break;
        }

        const mdiff = mod.updateSource(m, { dryRun: true });
        if (!foundry.utils.isEmpty(mdiff)) {
          changed = true;
          break;
        }
      }

      if (!changed) delete diff.modifiers;
    }

    return diff;
  }

  /**
   * @category Document
   * @internal
   * @param {object} data
   */
  static pruneData(data) {
    if (!data.default) delete data.default;

    if (data.modifiers?.length > 0) {
      for (const m of data.modifiers) {
        ItemConditionalModifier.pruneData(m);
      }
    } else {
      delete data.modifiers;
    }
  }
}

/**
 * Individual modifier in a conditional bundle.
 *
 * @hideconstructor
 * @extends foundry.abstract.DataModel<ConditionalModifierData>
 */
export class ItemConditionalModifier extends ReplaceableSourceMixin(CompactingMixin(PreparedModel)) {
  /**
   * Metadata mimicking Foundry documents
   *
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    name: "Modifier",
    label: "Modifier", // TODO: i18n
  });

  /**
   * @hidden
   * @override
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      _id: new IDField(),
      formula: new FormulaField(),
      target: new fields.StringField(), // modifier on what?
      subTarget: new fields.StringField(), // which attack is this targeting?
      type: new fields.StringField({ required: false, initial: undefined }), // Bonus type
      damageType: new fields.SetField(new fields.StringField({ blank: false, nullable: false, required: true }), {
        required: false,
        initial: undefined,
      }),
      critical: new fields.StringField({ required: false, initial: undefined }), // Does this target normal or critical confirm? or which kind of damage is this in relation to crits?
    };
  }

  prepareData() {
    this.type ??= "untyped";

    // Initialize defaults for attack and damage modifiers if not present
    switch (this.target) {
      case "damage":
        this.subTarget ??= "allDamage";
        this.critical ??= "normal";
        break;
      case "attack":
        this.subTarget ??= "allAttack";
        this.critical ??= "normal";
        break;
    }
  }

  /**
   * Retrieve UUID
   *
   * Relies on {@link pf1.component.ItemConditional.getEmbeddedDocument | ItemConditional#getEmbeddedDocument()} to function with fromUuid() and similar functions.
   *
   * @category Document
   * @type {string}
   */
  get uuid() {
    return this.parent.uuid + `.${this.constructor.metadata.name}.${this.id}`;
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    if (!source) return;

    // Convert subtarget
    const reResult = source.subTarget?.match(/^attack\.([0-9]+)/);
    if (reResult) {
      source.subTarget = `attack_${reResult[1]}`;
    }

    if (source.damageType && !Array.isArray(source.damageType)) {
      const custom =
        source.damageType.custom
          ?.split(";")
          .map((t) => t?.trim())
          .filter((t) => !!t) ?? [];
      const standard = source.damageType.values ?? [];
      source.damageType = [...standard, ...custom];
    }

    // Move effect.dc and effect.cl to dc and cl
    if (source.target === "effect") {
      if (["dc", "cl"].includes(source.subTarget)) {
        source.target = source.subTarget;
        source.subTarget = undefined;
      }
    }
    // Remove redundant subtarget
    if (["cl", "dc"].includes(source.target)) source.subTarget = undefined;
    // Move misc.charges to charges
    if (source.target === "misc") {
      if (source.subTarget === "charges") {
        source.target = source.subTarget;
        source.subTarget = undefined;
      }
    }

    if (source.target === "damage") {
      if (source.type?.includes(";")) {
        source.damageType = source.type.split(";");
        source.type = "";
      }
    }

    return super.migrateData(source);
  }

  /**
   * @category Document
   * @type {string}
   */
  get id() {
    return this._id;
  }

  /**
   * Part ID string
   *
   * @type {string}
   */
  get partID() {
    const parts = [this.target];
    if (this.subTarget) parts.push(this.subTarget);
    if (this.critical) parts.push(this.critical);
    return parts.join(".");
  }

  /**
   * Whether the conditional modifier is empty by checking if the fields default values haven't changed.
   *
   * @type {boolean}
   */
  get isEmpty() {
    return (
      (!this.formula || this.formula === this.schema.fields.formula.initial) &&
      (!this.target || this.target === this.schema.fields.target.initial)
    );
  }

  /**
   * Create conditional modifier
   *
   * @category Document
   * @param {ConditionalModifierData | ConditionalModifierData[]} data - Creation data
   * @param {object} context - Context data
   * @param {ItemConditional} context.parent - Parent conditional
   * @returns {Promise<ItemConditionalModifier[]>} - Created modifiers
   */
  static async create(data, context = {}) {
    const { parent } = context;
    if (!(parent instanceof pf1.components.ItemConditional))
      throw new Error("Conditional modifier's parent must be a Conditional");

    if (!Array.isArray(data)) data = [data];

    const modifiers = parent.toObject().modifiers ?? [];

    // Prepare data
    data = data.map((dataObj) => new this(dataObj).toObject());
    modifiers.push(...data);

    // Update parent
    await parent.update({ modifiers });

    // Return results
    return data.map((o) => parent.modifiers.get(o._id));
  }

  /**
   * Update modifier
   *
   * @category Document
   * @param {object} updateData
   * @param {object} [options]
   * @returns {Promise<Action>} - Updated action
   */
  async update(updateData, options = {}) {
    if (options.dryRun) return this.updateSource(updateData, { dryRun: true });

    const diff = this._getDiff(updateData);
    if (foundry.utils.isEmpty(diff)) return;

    const newData = new ItemConditionalModifier(this.toObject());
    newData.updateSource(diff);

    // Replace data
    const modifiers = this.parent.modifiers.map((m) => m.toObject());
    modifiers.findSplice((m) => m._id === this.id, newData.toObject());

    // Commit update
    return this.parent.update({ modifiers });
  }

  /**
   * Delete this individual modifier.
   *
   * @category Document
   * @returns {Promise<Action>} - Updated action
   */
  async delete() {
    const modifiers = this.parent.modifiers.map((m) => m.toObject());
    modifiers.findSplice((m) => m._id === this.id);
    return this.parent.update({ modifiers });
  }

  /**
   * Gets deeply tested diff
   *
   * Used by {@link Action#update()} indirectly to determine if update is actually necessary.
   *
   * @internal
   * @hidden
   * @param {object} data
   * @returns {boolean} - False if no real modification happened
   */
  _getDiff(data) {
    const diff = this.updateSource(data, { dryRun: true });

    if (diff.damageType && diff.damageType.length === this.damageType?.length) {
      const ddiff = foundry.utils.diffObject(diff.damageType, this.damageType);
      if (foundry.utils.isEmpty(ddiff)) delete diff.damageType;
    }

    return diff;
  }

  /**
   * @category Document
   * @internal
   * @param {object} source
   */
  static pruneData(source) {
    if (!source.type) delete source.type;
    if (!source.formula) delete source.formula;
    if (!source.critical || source.critical === "normal") delete source.critical;
    if (!source.target) delete source.target;
    if (!source.subTarget) delete source.subTarget;

    if (!["attack", "damage"].includes(source.target)) {
      delete source.critical;
    }

    // Damage type is only meaningful with damage target
    if (source.target === "damage") {
      if (source.damageType?.length) {
        source.damageType = [...new Set(source.damageType)].filter((t) => !!t);
      }
      if (!(source.damageType?.length > 0)) delete source.damageType;
    } else {
      delete source.damageType;
    }

    // These don't use bonus typing
    if (["damage", "size", "charges", "critMult", "cl", "sl"].includes(source.target)) {
      delete source.type;
    }
  }
}
