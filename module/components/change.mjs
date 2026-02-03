import { getChangeFlat, getSourceInfo } from "@actor/utils/apply-changes.mjs";
import { RollPF } from "@dice/roll.mjs";

import { DocumentLikeModel } from "../models/abstract/document-like-model.mjs";
import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

import { IDField } from "@datafields/id-field.mjs";
import { FormulaField } from "@datafields/formula-field.mjs";

/**
 * Change datamodel
 *
 * @hideconstructor
 */
export class ItemChange extends ReplaceableSourceMixin(CompactingMixin(DocumentLikeModel)) {
  /**
   * Metadata mimicking Foundry documents
   *
   * @category Document
   * @internal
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
      value: new fields.NumberField({ required: false, persist: false }),
      flavor: new fields.StringField({ blank: true, initial: undefined, required: false, persist: false }),
      continuous: new fields.BooleanField({ initial: undefined, required: false, persist: false }),
      builtIn: new fields.BooleanField({ initial: undefined, required: false, persist: false }),
    };
  }

  /**
   * @hidden
   * @override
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
   * @readonly
   */
  updateTime = new Date();

  /**
   * Either parent name or flavour text.
   *
   * @type {string}
   */
  get name() {
    return this.parent?.name || this.flavor; // TODO: Favor flavor or display both?
  }

  /**
   * Parent document
   *
   * @category Document
   * @type {Actor|Item|undefined}
   */
  get document() {
    const parent = this.parent;
    if (parent instanceof foundry.abstract.TypeDataModel) return parent.parent;
    return parent;
  }

  /**
   * Retrieve UUID
   *
   * Relies on {@link pf1.documents.item.ItemBasePF.getEmbeddedDocument | Item#getEmbeddedDocument()} override to function with fromUuid() and similar functions.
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
   * @category Document
   * @internal
   */
  prepareData() {
    this.value ??= 0;
    this.priority ??= 0;
    this.operator ||= "add";
    this.flavor ||= this.document?.name.replaceAll(/\[|\]/g, "") || this.type;
  }

  /**
   * Creates a change.
   *
   * @category Document
   * @param {object[]} data - Data to initialize the change(s) with.
   * @param {object} context - An object containing context information.
   * @param {ItemPF} [context.parent] - The parent entity to create the change within.
   * @returns {Promise<ItemChange[]>} The resulting changes, or an empty array if nothing was created.
   */
  static async create(data, { parent = null } = {}) {
    if (!Array.isArray(data)) data = [data];

    if (parent instanceof pf1.documents.item.ItemPF) {
      // Prepare data
      data = data.map((dataObj) => new this(dataObj).toObject());

      const oldChangeData = parent.toObject().system.changes ?? [];

      // Catalog existing IDs
      const ids = new Set(oldChangeData.map((c) => c._id));
      // Remove invalid IDs
      ids.delete(undefined);
      ids.delete("");
      // Ensure new data has unique IDs that don't conflict with old
      const newIds = new Set();
      for (const c of data) {
        c._id ||= foundry.utils.randomID(8);
        while (ids.has(c._id)) c._id = foundry.utils.randomID(8);
        ids.add(c._id);
        newIds.add(c._id);
      }

      // Update parent
      const newChangeData = [...oldChangeData, ...data];
      await parent.update({ "system.changes": newChangeData });

      // Return results
      return parent.changes.filter((c) => newIds.has(c._id));
    }

    return [];
  }

  /**
   * @category Document
   */
  async delete() {
    const item = this.document;
    if (!item) throw new Error("Can not delete Change not in an item");
    const changes = item.toObject().system.changes ?? [];
    const changeId = this.id;
    changes.findSplice((c) => c._id === changeId);
    return item.update({ "system.changes": changes });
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
   * @deprecated
   * @hidden
   */
  get source() {
    console.warn("ItemChange.source does not exist");
    return null;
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
   * @internal
   * @hidden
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
   * Update this change.
   *
   * @category Document
   * @param {object} data - Update data
   * @param {object} options - Additional options
   * @param {object} context - Update context
   * @throws {Error} - If change has no parent to update or the change does not exist on parent.
   * @returns {Promise<Item|null>} - Updated parent, or null if no update was performed (e.g. nothing changed)
   */
  async update(data, options = {}, context = {}) {
    if (!this.parent) throw new Error("ItemChange has no parent to update.");

    this.updateTime = new Date();

    this._preUpdate(data);
    // Prevent ID alterations
    if (data._id) delete data._id;

    const changes = this.document.toObject().system.changes ?? [];

    const idx = changes.findIndex((change) => change._id === this.id);
    if (idx === -1) {
      throw new Error(`Change #${this.id} not found on parent ${this.document.uuid}`);
    } else {
      // Temporary change to validate the update
      const tc = new this.constructor(this.toObject());
      const updated = tc.updateSource(data);
      // Omit update if nothing would change
      if (foundry.utils.isEmpty(updated)) return null;

      changes[idx] = tc.toObject();
      return this.document.update({ "system.changes": changes }, context);
    }
  }

  /**
   * Safely apply this change to an actor, catching any errors.
   *
   * @internal
   * @see {@link ItemChange#applyChange}
   * @param {ActorPF} actor - The actor to apply the change's data to.
   * @param {string[]} [targets] - Property paths to target on the actor's data.
   * @param {object} [options] - Optional options to change the behavior of this function.
   */
  _safeApplyChange(actor, targets = null) {
    this.reset();

    try {
      this.applyChange(actor, targets);
    } catch (error) {
      const parent = this.document;
      if (parent?.isOwner || actor.isOwner) {
        const msgSourceReference = parent
          ? `from ${parent.name} [${parent.uuid}] to ${actor.name}`
          : `to ${actor.name} [${actor.uuid}]]`;
        const errorMessage = `Failed to apply ItemChange ${this.id} ${msgSourceReference}`;
        const errorData = {
          change: this,
          parent: parent,
          actor,
          targets,
        };
        Hooks.onError("ItemChange#applyChange", error, {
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
    if (!this.formula) return;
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
   * @internal
   * @experimental
   */
  reset() {
    this.#evaluated = false;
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

    this.evaluate(rollData);

    const value = this.value;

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
            foundry.utils.setProperty(actor, t, base + value);
            current.value ??= 0;
            current.value += value;
          } else {
            // Use higher value only
            const diff = current.value === null ? value : Math.max(0, value - (current.value ?? 0));
            foundry.utils.setProperty(actor, t, base + diff);
            current.value = Math.max(current.value ?? 0, value);
          }
          break;
        }
        case "set":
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
   * Applies this change's info to an actor's `sourceInfo`.
   * Info is only added if either the {@link type | modifier type} allows stacking or the {@link value} is higher than the previous value.
   * If the modifier type is not stacking and this change's info is added, existing and now ineffective info entries are removed.
   *
   * @param {ActorPF} actor - The actor to apply the change's data to.
   * @returns {void}
   */
  applySourceInfo(actor) {
    const sourceInfoTargets = this.getSourceInfoTargets(actor);
    const value = this.value;

    const parent = this.document;

    // This Change's info entry data
    const newEntry = new pf1.components.SourceInfo(value, this);

    switch (this.operator) {
      case "add":
        if (pf1.config.stackingBonusTypes.has(this.type)) {
          // Always add stacking entries
          const sourceInfoGroup = value >= 0 ? "positive" : "negative";
          for (const si of sourceInfoTargets) {
            getSourceInfo(actor.sourceInfo, si)[sourceInfoGroup].push(newEntry);
          }
        } else {
          for (const infoTarget of sourceInfoTargets) {
            const sourceInfoGroup = value >= 0 ? "positive" : "negative";
            const sInfo = getSourceInfo(actor.sourceInfo, infoTarget)[sourceInfoGroup];

            // Assume this Change's info entry should be added
            let doAdd = true;

            // The value of the this Change's source info entry for this specific target
            let sumValue = value;

            // Check if there already is an info entry with which this Change should be combined
            // This is the case for `enhancement` and `base` entries otherwise sharing parent and target
            const oldEntry = sInfo.find((infoEntry) => {
              const hasSameParent = infoEntry.change?.document === parent;
              const isEnh =
                (infoEntry.change?.type === "base" && this.type === "enh") ||
                (infoEntry.change?.type === "enh" && this.type === "base");
              const hasSameTarget = infoEntry.change?.target === this.target;
              return hasSameParent && isEnh && hasSameTarget;
            });
            if (oldEntry) {
              doAdd = false;
              if (oldEntry.change?.type === "base") {
                // This Change enhances an existing base
                oldEntry.value += value;
                continue;
              } else {
                // This Change replaces an existing `enhancement` entry with its own `base` entry, using the sum of both values
                sumValue += oldEntry.value;
                // Check whether the combined entry should exist, or if another entry is already better than it
                const hasHighestValue = !sInfo.some((entry) => {
                  const isSameModifier = entry.modifier === newEntry.modifier;
                  const target = entry.change?.target;
                  const isSameTarget = target ? target === this.target : true;
                  const hasHigherValue = entry.value > sumValue;
                  return isSameModifier && isSameTarget && hasHigherValue;
                });
                // If the merged entry is the best, replace the existing entry with it
                sInfo.findSplice((entry) => entry === oldEntry, hasHighestValue ? newEntry.clone(sumValue) : undefined);
              }
            }

            // Determine whether there is an entry with a higher value; remove entries with lower values
            if (this.type) {
              for (const oldEntry of sInfo) {
                if (!oldEntry.change?.type) continue;
                const isSameType = oldEntry.change?.type === this.type;
                if (!isSameType) continue;
                if (oldEntry.value < sumValue) {
                  sInfo.splice(sInfo.indexOf(oldEntry), 1);
                } else {
                  doAdd = false;
                }
              }
            }

            if (doAdd) sInfo.push(newEntry.clone());
          }
        }
        break;
      case "set":
        for (const si of sourceInfoTargets) {
          getSourceInfo(actor.sourceInfo, si).positive.push(newEntry.clone());
        }
        break;
    }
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
   * @hidden
   * @override
   */
  toObject(source, prune) {
    const data = super.toObject(source, prune);

    // Cleanup: Following are never meant to be stored
    for (const [key, field] of Object.entries(this.schema.fields)) {
      if (field.options.persist === false) {
        delete data[key];
      }
    }

    return data;
  }
}
