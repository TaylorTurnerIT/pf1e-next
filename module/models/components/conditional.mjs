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
      modifiers: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.models.components.ConditionalModifier)),
    };
  }

  static migrateData(source, ...args) {
    // @since PF1 vNEXT
    if (Array.isArray(source.modifiers)) {
      const modifiers = {};
      for (const mod of source.modifiers) {
        let id = mod._id;
        while (id in modifiers) {
          id = foundry.utils.randomID(8);
        }
        mod._id = id;
        modifiers[id] = mod;
      }
      source.modifiers = modifiers;
    }

    return super.migrateData(source, ...args);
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
    /** @type {foundry.utils.Collection<string, pf1.models.components.ConditionalModifier>} */
    const collection = this._modifiers;
    const prior = new Collection(collection.entries());
    collection.clear(); // TODO: Remove specific entries after the loop instead of full clear here

    // HACK: this causes modifier datamodels to be re-initialized
    // It would be better for the system if we didn't make this persistent reference guarantee
    for (const [id, entry] of Object.entries(this.modifiers)) {
      const old = prior.get(id);
      if (old) {
        old.replaceSource({ ...entry._source, _id: id });
        collection.set(id, old);
      }
      else {
        collection.set(
          id,
          new pf1.models.components.ConditionalModifier({ ...entry._source, _id: id }, { parent: this, strict: false }),
        );
      }
    }

    this.modifiers = collection;
  }

  /**
   * Create new conditional
   *
   * @category Document
   * @param {ConditionalData | ConditionalData[]} data - Data to create conditional(s) from.
   * @param {object} context - Context data
   * @param {pf1.models.components.Action} context.parent Parent action to add the conditional to.
   * @throws {Error} - If no valid parent is defined.
   * @returns {Proimise<Conditional[]>} - Created conditionals
   */
  static async create(data, context = {}) {
    const { parent } = context;

    if (!(parent instanceof pf1.models.components.Action))
      throw new Error("Can not create conditionals without parent Action");

    if (!Array.isArray(data)) data = [data];

    const existing = new Set(parent.conditionals.keys());

    const createData = {};
    for (const entry of data) {
      entry._id ??= foundry.utils.randomID(8);
      while (existing.has(entry._id)) {
        entry._id = foundry.utils.randomID(8);
      }
      createData[entry._id] = entry;
    }

    // Update parent
    await parent.update({ conditionals: createData });

    // Return results
    return Object.keys(createData).map((key) => parent.conditionals.get(key));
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
   * @returns {Promise<Conditional | object | undefined>} - Updated conditional or nothing if no update was performed.
   */
  async update(updateData, options = {}) {
    const diff = this.updateSource(updateData, { dryRun: true });
    delete diff._id; // Prevent ID drift
    if (options.dryRun) return diff;
    if (foundry.utils.isEmpty(diff)) return;

    // Commit update
    updateData = { conditionals: { [this.id]: diff } };
    await this.parent.update(updateData);
    return this;
  }

  /**
   * Delete conditional
   *
   * @category Document
   * @returns {ReturnType<pf1.models.components.Action["update"]>}
   */
  async delete() {
    console.debug("PF1 | Deleting", this.uuid);
    return this.parent.update({ conditionals: { [this.id]: _del } });
  }

  /**
   * @internal
   * @category Document
   * @param {object} data
   */
  static pruneData(data) {
    if (!data.default) delete data.default;

    if (foundry.utils.isEmpty(data.modifiers)) {
      delete data.modifiers;
    }
    else {
      for (const m of Object.values(data.modifiers)) {
        pf1.models.components.ConditionalModifier.pruneData(m);
      }
    }
  }
}
