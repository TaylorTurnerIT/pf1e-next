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
export class Conditional extends ReplaceableSourceMixin(CompactingMixin(PreparedModel)) {
  /**
   * Metadata mimicking Foundry documents
   *
   * @internal
   * @category Document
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
      modifiers: new fields.ArrayField(new fields.EmbeddedDataField(pf1.models.components.ConditionalModifier)),
    };
  }

  #UUID;
  /**
   * Retrieve UUID
   *
   * Relies on {@link pf1.component.Action.getEmbeddedDocument | Action#getEmbeddedDocument()} to function with fromUuid() and similar functions.
   *
   * @category Document
   * @type {string}
   */
  get uuid() {
    if (!this.parent) return this.id ? [this.constructor.metadata.name, this.id].join(".") : null;
    this.#UUID ??= [this.parent.uuid, this.constructor.metadata.name, this.id].join(".");
    return this.#UUID;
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
   * @returns {pf1.models.components.ConditionalModifier | undefined}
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
   * @internal
   * @category Document
   */
  prepareData() {
    this.default ??= false;

    this._prepareModifiers();
  }

  /**
   * @internal
   * @category Document
   */
  _prepareModifiers() {
    /** @type {Collection<string, pf1.models.components.ConditionalModifier>} */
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
   * @returns {Proimise<Conditional[]>} - Created conditionals
   */
  static async create(data, context = {}) {
    const { parent } = context;

    if (!(parent instanceof pf1.models.components.Action))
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
   * @category Document
   * @type {string}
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
   * @returns {Awaited<ReturnType<pf1.models.components.Action["update"]>>}
   */
  async update(updateData, options = {}) {
    if (options.dryRun) return this.updateSource(updateData, { dryRun: true });

    // Check if anything changed
    const diff = this._getDiff(updateData, { dryRun: true });
    if (foundry.utils.isEmpty(diff)) return;

    // Create update
    const newData = new Conditional(this.toObject());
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
   * @returns {ReturnType<pf1.models.components.Action["update"]>}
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
   * @hidden
   * @internal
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
   * @internal
   * @category Document
   * @param {object} data
   */
  static pruneData(data) {
    if (!data.default) delete data.default;

    if (data.modifiers?.length > 0) {
      for (const m of data.modifiers) {
        pf1.models.components.ConditionalModifier.pruneData(m);
      }
    } else {
      delete data.modifiers;
    }
  }
}
