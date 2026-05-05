import { getChangeFlat } from "@root/utils/apply-changes.mjs";
import { RollPF } from "@dice/roll.mjs";

import { DocumentLikeModel } from "../abstract/document-like-model.mjs";
import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

import { IDField } from "@datafields/id-field.mjs";
import { FormulaField } from "@datafields/formula-field.mjs";

/**
 * Change datamodel
 *
 * @hideconstructor
 * @extends foundry.abstract.DataModel<ChangeData>
 */
export class Change extends ReplaceableSourceMixin(CompactingMixin(DocumentLikeModel)) {
  /**
   * Metadata mimicking Foundry documents
   *
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    name: "Change",
    label: "Change", // TODO: i18n
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;
    return {
      _id: new IDField({ initial: () => foundry.utils.randomID(8) }),
      formula: new FormulaField(),
      operator: new fields.StringField({ blank: false, choices: ["add", "set"], required: false }),
      target: new fields.StringField({ blank: true, required: false }),
      type: new fields.StringField({ blank: false, required: false, initial: "untyped" }),
      priority: new fields.NumberField({ required: false }),
      // Derived only fields
      value: new fields.NumberField({ required: false, persisted: false }),
      flavor: new fields.StringField({ blank: true, initial: undefined, required: false, persisted: false }),
      continuous: new fields.BooleanField({ initial: undefined, required: false, persisted: false }),
      builtIn: new fields.BooleanField({ initial: undefined, required: false, persisted: false }),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source) {
    if (Array.isArray(source)) {
      source = {
        formula: source[0],
        // source[1] is obsolete
        target: source[2],
        type: source[3],
      };
    }

    // Update terminology
    if (source.subTarget) {
      source.target = source.subTarget;
      delete source.subTarget;
    }
    if (source.modifier) {
      source.type = source.modifier;
      delete source.modifier;
    }

    // Script operator is no longer supported
    // And migrate legacy operators
    switch (source.operator) {
      case "script":
        source.operator = "add";
        break;
      case "+":
        source.operator = "add";
        break;
      case "=":
        source.operator = "set";
        break;
      // No default
    }

    // Replace targets with .subSkills. for ones without
    // @since PF1 v10
    if (source.target?.includes(".subSkills.")) {
      source.target = source.target.replace(".subSkills.", ".");
    }

    // Remove use of penalty bonus type
    // @since PF1 v10
    if (source.type === "penalty") {
      // Convert the special ability score case to specific target
      if (source.target in pf1.config.abilities) {
        source.target = `${source.target}Pen`;
      }
      source.type = "untyped";
    }

    return super.migrateData(source);
  }

  /**
   * Either parent name or flavour text.
   *
   * @type {string}
   */
  get name() {
    return this.document?.name || this.flavor; // TODO: Favor flavor or display both?
  }

  /**
   * Parent document
   *
   * @category Document
   * @type {ActorPF | ItemPF | undefined}
   */
  get document() {
    const parent = this.parent;
    if (parent instanceof foundry.abstract.TypeDataModel) return parent.parent;
    return parent;
  }

  /**
   * Retrieve UUID
   *
   * Relies on {@link pf1.documents.ItemBasePF.getEmbeddedDocument | Item#getEmbeddedDocument()} override to function with fromUuid() and similar functions.
   *
   * @category Document
   * @type {string}
   */
  get uuid() {
    return this.document?.uuid + `.${this.constructor.metadata.name}.${this.id}`;
  }

  /**
   * Quasi-unique ID within actors change set to avoid conflicts
   *
   * This is not actually guaranteed to be unique, just more so than base {@link id}
   *
   * @returns {string}
   */
  get uniqueId() {
    const parentId = this.document?.id ?? "__virtual";
    return `${parentId}-${this.id}`;
  }

  /**
   * Whether the change is empty by checking if the fields default values haven't changed.
   *
   * @type {boolean}
   */
  get isEmpty() {
    return !this.formula && !this.target;
  }

  /**
   * Prepare in-memory data.
   *
   * @internal
   * @category Document
   */
  prepareData() {
    this.value ??= 0;
    this.priority ??= 0;
    this.operator ||= "add";
    this.flavor ||= this.document?.name.replaceAll(/\[|\]/g, "") || this.type;

    this.builtIn ??= false;
    this.continuous ??= false;

    Object.defineProperty(this, "active", {
      value: this.target && this.formula,
      configurable: true,
      writable: false,
      enumerable: false,
    });
  }

  /**
   * Is this Change active?
   *
   * Changes with either no target nor formula are considered inactive.
   *
   * @type {boolean}
   */
  get isActive() {
    return this.target?.length && this.formula?.length;
  }

  /**
   * Creates a change.
   *
   * @category Document
   * @param {ChangeData | ChangeData[]} data - Data to initialize the change(s) with.
   * @param {object} context - An object containing context information.
   * @param {pf1.documents.ItemPF} [context.parent] - The parent entity to create the change within.
   * @returns {Promise<Change[]>} The resulting changes, or an empty array if nothing was created.
   */
  static async create(data, { parent = null } = {}) {
    if (!Array.isArray(data)) data = [data];

    if (!(parent instanceof Item)) throw new Error("Parent must be an Item instance");

    // Prepare data
    data = data.map((dataObj) => new this(dataObj).toObject());

    // Ensure unique IDs
    for (const d of data) {
      d._id ??= foundry.utils.randomID();
      while (parent.changes.has(d._id)) {
        d._id = foundry.utils.randomID();
      }
    }

    // Update parent
    const itemUpdate = { system: { changes: {} } };

    for (const d of data) {
      itemUpdate.system.changes[d._id] = d;
    }

    await parent.update(itemUpdate);

    // Return results
    return data.map((d) => parent.changes.get(d._id)).filter(Boolean);
  }

  /**
   * Update this change.
   *
   * @category Document
   * @param {object} changes - Update data
   * @param {object} options - Additional options
   * @param {object} context - Update context
   * @throws {Error} - If change has no parent to update or the change does not exist on parent.
   * @returns {Promise<pf1.documents.ItemPF | void>} - Updated parent, or undefined if no update was performed
   */
  async update(changes, options = {}, context = {}) {
    const item = this.document;
    if (!(item instanceof Item)) throw new Error("Change has no parent to update.");

    this._preUpdate(changes);

    // Prevent ID alterations
    delete changes._id;

    // Omit update if nothing would change
    const diff = this.updateSource(changes, { dryRun: true });
    if (foundry.utils.isEmpty(diff)) return;

    context.pf1 = { action: "updateChange", changeId: this.id };
    const itemUpdate = { system: { changes: { [this.id]: diff } } };
    return item.update(itemUpdate, context);
  }

  /**
   * Delete Change from underlying document
   *
   * @category Document
   * @returns {ReturnType<pf1.documents.ItemPF["update"]>}
   */
  async delete() {
    const item = this.document;
    if (!(item instanceof Item)) throw new Error("Can not delete Change not in an item");

    const context = { pf1: { action: "deleteChange", changeId: this.id } };

    const itemUpdate = { system: { changes: { [`-=${this.id}`]: null } } };

    return item.update(itemUpdate, context);
  }

  /**
   * Change ID
   *
   * @category Document
   * @type {string}
   */
  get id() {
    return this._id;
  }

  /**
   * CSS Template Class
   *
   * @type {string}
   */
  get cssClass() {
    if (this.isSimple) return "simple";
    if (this.isDeferred) return "roll";
    return "deterministic";
  }

  /**
   * Is simple?
   *
   * Simple changes are evaluated before roll data becomes available.
   *
   * @type {boolean}
   */
  get isSimple() {
    const targetData = pf1.config.buffTargets[this.target];
    return targetData?.simple ?? false;
  }

  /**
   * Is deferred?
   *
   * Deferred changes are evaluated only when rolled.
   *
   * @type {boolean}
   */
  get isDeferred() {
    const targetData = pf1.config.buffTargets[this.target];
    if (targetData) return targetData.deferred ?? false;

    // Also any per-skill change is deferred
    return /^skill\./.test(this.target);
  }

  /**
   * Does this change distance of something?
   *
   * Affects mostly presentation.
   *
   * @type {boolean}
   */
  get isDistance() {
    return /speed|sense/i.test(this.target);
  }

  /**
   * @deprecated - Remove with PF1 vNEXT+1
   * @hidden
   * @category Deprecated
   */
  get source() {
    throw new Error("Change#source does not exist");
  }

  /** @type {keyof typeof pf1.config.buffTargets} */
  get category() {
    return this.target.split(".")[0];
  }

  getSourceInfoTargets(actor) {
    switch (this.target) {
      case "aac":
      case "sac":
      case "nac":
        return ["system.attributes.ac.normal.total", "system.attributes.ac.flatFooted.total"];
    }

    // Return default targets
    return getChangeFlat(actor, this.target, this.type);
  }

  /**
   * @hidden
   * @internal
   * @param {object} data - Data to update with
   */
  _preUpdate(data) {
    // Make sure sub-target is valid
    /*
    // BUG: This does not work reliably for much anything but skills
    const targetCategory = data.target?.split(".").shift();
    if (targetCategory) {
      const target = data.target || this.target;
      const changeTargets = this.parent.getChangeTargets(targetCategory);
      if (changeTargets[target] == null) {
        console.error(`Invalid change target ${target}, resetting.`);
        data.target = "";
      }
    }
    */
  }

  /**
   * @override
   * @hidden
   */
  updateSource(data, options) {
    // Shallow copy to avoid altering things for caller
    data = { ...data };
    // Prevent ID alterations
    if (this.id && data._id) delete data._id;

    return super.updateSource(data, options);
  }

  /**
   * Safely apply this change to an actor, catching any errors.
   *
   * @see {@link Change#applyChange}
   * @internal
   * @param {ActorPF} actor - The actor to apply the change's data to.
   * @param {string[]} [targets] - Property paths to target on the actor's data.
   * @param {object} [options] - Optional options to change the behavior of this function.
   */
  _safeApplyChange(actor, targets = null) {
    if (!this.isActive) return;

    this.reset();

    try {
      this.applyChange(actor, targets);
    } catch (error) {
      const parent = this.document;
      if (actor.isOwner) {
        const msgSourceReference = parent
          ? `from ${parent.name} [${parent.uuid}] to ${actor.name}`
          : `to ${actor.name} [${actor.uuid}]]`;
        const errorMessage = `Failed to apply Change ${this.id} ${msgSourceReference}`;
        const errorData = {
          change: this,
          parent: parent,
          actor,
          targets,
        };
        Hooks.onError("Change#applyChange", error, {
          msg: errorMessage,
          log: "error",
          data: errorData,
        });
        ui.notifications?.error(error.message, { console: false });
      }
    }
  }

  #evaluated = false;

  /**
   * Evaluate change
   *
   * @param {object} rollData - Roll data
   */
  evaluate(rollData) {
    if (!this.formula) {
      this.#evaluated = true;
      return;
    }
    if (this.#evaluated) return;

    // Plain number
    if (!isNaN(this.formula)) {
      this.value = parseFloat(this.formula);
    }
    // Deferred value handling
    else if (this.isDeferred && RollPF.parse(this.formula).some((t) => !t.isDeterministic)) {
      this.value = RollPF.replaceFormulaData(this.formula, rollData, { missing: 0 });
    }
    // Normal
    else {
      this.value = RollPF.safeRollSync(
        this.formula,
        rollData,
        { formula: this.formula, change: this, rollData },
        { suppressError: parent && !parent.isOwner },
        { maximize: true }
      ).total;
    }

    this.#evaluated = true;
  }

  /**
   * Reset internal evaluation state.
   *
   * Automatically called by {@link _safeApplyChange}
   *
   * @experimental
   * @internal
   */
  reset() {
    this.#evaluated = false;
  }

  get isEvaluated() {
    return this.#evaluated;
  }

  constraints = null;

  #ALIASES;
  /**
   * Set roll data aliases
   *
   * @example
   * ```js
   * ch.setAliases({ class: "classes.wizard" })
   * ```
   * @remarks
   * - No deep aliasing is supported for target keys.
   *
   * @param {Record<string,string>} aliases - Target to source mapping.
   */
  setAliases(aliases) {
    this.#ALIASES = aliases;
  }

  /**
   * Applies this change to an actor.
   *
   * @param {ActorPF} actor - The actor to apply the change's data to.
   * @param {Array<string>} [targets] - Property paths to target on the actor's data.
   * @param {object} [options] - Optional options to change the behavior of this function.
   * @param {object} [options.rollData] - Roll data
   */
  applyChange(actor, targets = null, { rollData } = {}) {
    // Prepare change targets
    targets ??= this.getTargets(actor);

    const parent = this.document;
    rollData ??= parent ? parent.getRollData({ refresh: true }) : actor.getRollData({ refresh: true });

    const allOverrides = actor.changeOverrides;

    if (this.#ALIASES) {
      rollData = { ...rollData };
      for (const [key, path] of Object.entries(this.#ALIASES)) {
        rollData[key] = foundry.utils.getProperty(rollData, path);
      }
    }

    this.evaluate(rollData);

    let value = this.value;

    for (const t of targets) {
      const operator = this.operator;
      const overrideGroup = allOverrides[t]?.[operator];

      // HACK: Data prep change application creates overrides; only changes meant for manual comparison lack them,
      // and those do not have to be applied to the actor.
      // This hack enables calling applyChange on Changes that are not meant to be applied, but require a call to
      // determine effective operator and/or value.
      if (!overrideGroup) continue;
      if (!t) continue;

      const current = overrideGroup[this.type];

      switch (operator) {
        case "add": {
          if (value === 0) break;

          let base = foundry.utils.getProperty(actor, t);

          // Don't change non-existing ability scores
          if (base == null) {
            if (t.startsWith("system.abilities")) continue;
            base = 0;
          }

          // Deferred formula
          // TODO: Replace this type check with something else
          if (typeof value === "string") break;

          // Skip positive dodge modifiers if lose dex to AC is in effect
          if (actor.changeFlags.has("loseDexToAC") && value > 0 && this.type === "dodge" && this.isAC) continue;

          if (pf1.config.stackingBonusTypes.has(this.type)) {
            // Add stacking bonus
            let newValue = base + value;
            if (this.constraints) {
              newValue = Math.clamp(newValue, this.constraints.min ?? -Infinity, this.constraints.max ?? Infinity);
            }

            foundry.utils.setProperty(actor, t, newValue);
            current.value ??= 0;
            current.value += value;
          } else {
            // Use higher value only
            const diff = current.value === null ? value : Math.max(0, value - (current.value ?? 0));

            let newValue = base + diff;
            if (this.constraints) {
              newValue = Math.clamp(newValue, this.constraints.min ?? -Infinity, this.constraints.max ?? Infinity);
            }

            foundry.utils.setProperty(actor, t, newValue);
            current.value = Math.max(current.value ?? 0, value);
          }
          break;
        }
        case "set":
          if (this.constraints) {
            value = Math.clamp(value, this.constraints.min ?? -Infinity, this.constraints.max ?? Infinity);
          }

          foundry.utils.setProperty(actor, t, value);
          current.value = value;
          break;
      }

      // Adjust ability modifier
      const modifierChanger = t.match(/^system\.abilities\.([a-zA-Z0-9]+)\.(?:total|penalty|base)$/);
      const abilityTarget = modifierChanger?.[1];
      if (abilityTarget) {
        const ability = actor.system.abilities[abilityTarget];

        const abilityTotal = actor.changeFlags.has(`noAblScore.${abilityTarget}`) ? null : ability.total;
        ability.mod = pf1.utils.getAbilityModifier(abilityTotal, {
          damage: ability.damage,
          penalty: ability.penalty,
        });
      }
    }
  }

  /**
   * Does this target any kind of AC?
   *
   * @type {boolean}
   */
  get isAC() {
    return pf1.config.acBuffTargets.has(this.target);
  }

  /**
   * @see {@link getChangeFlat}
   * @param {ActorPF} actor - Actor instance
   * @returns {Array<string>} - Valid targets for this change on specified actor
   */
  getTargets(actor) {
    // TODO: Cache the result. It's not going to change
    return getChangeFlat(actor, this.target, this.type, this.value);
  }

  /**
   * @category Document
   * @param source
   */
  static pruneData(source) {
    // Null/zero priority is pointless
    if (source.priority === null) delete source.priority;
    if (source.priority === 0) delete source.priority;

    // Clear undefined values
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined) delete source[key];
    }

    if (source.operator === "add") delete source.operator;

    delete source.value;
  }

  /**
   * @override
   * @hidden
   */
  toObject(source, prune) {
    const data = super.toObject(source, prune);

    // Cleanup: Following are never meant to be stored
    for (const [key, field] of Object.entries(this.schema.fields)) {
      if (field.options.persisted === false) {
        delete data[key];
      }
    }

    return data;
  }
}
