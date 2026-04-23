import { ReplaceableSourceMixin } from "../mixins/replaceable-source.mjs";
import { CompactingMixin } from "../mixins/compacting-mixin.mjs";
import { PreparedModel } from "../abstract/prepared-model.mjs";

/**
 * Individual modifier in a conditional bundle.
 *
 * @hideconstructor
 * @extends foundry.abstract.DataModel<ConditionalModifierData>
 */
export class ConditionalModifier extends ReplaceableSourceMixin(CompactingMixin(PreparedModel)) {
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
      _id: new pf1.models.fields.IDField(),
      formula: new pf1.models.fields.FormulaField(),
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
   * Relies on {@link pf1.models.component.Conditional.getEmbeddedDocument | Conditional#getEmbeddedDocument()} to function with fromUuid() and similar functions.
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
   * @param {Conditional} context.parent - Parent conditional
   * @returns {Promise<ConditionalModifier[]>} - Created modifiers
   */
  static async create(data, context = {}) {
    const { parent } = context;
    if (!(parent instanceof pf1.models.components.Conditional))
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

    const newData = new ConditionalModifier(this.toObject());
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
