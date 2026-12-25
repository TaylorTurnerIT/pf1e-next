import { RollPF } from "@dice/roll.mjs";
import {
  collectDenyDexCauses,
  effectiveDenyDex,
  hasUncannyDodge,
} from "@root/engine/deny-dex.ts";
import {
  computeIncrementalLegacyChangeDelta,
  getCanonicalChangeSourceKey,
  normalizeLegacyBucketKey,
} from "@root/engine/legacy-change-reducer.ts";

import { DocumentLikeModel } from "../abstract/document-like-model.mjs";
import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

import { IDField } from "@datafields/id-field.mjs";
import { FormulaField } from "@datafields/formula-field.mjs";

/**
 * Infer the single ability source key for direct ability-modifier formulas
 * (e.g. `@abilities.cha.mod`, `max(0, @abilities.cha.mod)`, `min(..., @abilities.cha.mod)`)
 * so legacy untyped Changes obey Paizo FAQ 2015 (no double-stacking same ability mod).
 *
 * Returns `null` for multi-ability or scaled formulas (e.g. `floor(@abilities.cha.mod / 2)`).
 *
 * @param {string | null | undefined} formula
 * @returns {"str" | "dex" | "con" | "int" | "wis" | "cha" | null}
 */
function inferDirectAbilitySource(formula) {
  if (typeof formula !== "string") return null;
  const trimmed = formula.trim();
  if (!trimmed) return null;
  const direct = /^(?:\(\s*)?\+?\s*@abilities\.(str|dex|con|int|wis|cha)\.mod(?:\s*\))?$/i.exec(trimmed);
  if (direct) return direct[1].toLowerCase();
  const maxBound = /^max\(\s*(?:@abilities\.(str|dex|con|int|wis|cha)\.mod\s*,\s*([^,()]+)|([^,()]+)\s*,\s*@abilities\.(str|dex|con|int|wis|cha)\.mod)\s*\)$/i.exec(trimmed);
  if (maxBound) {
    const ab = (maxBound[1] ?? maxBound[4]).toLowerCase();
    const other = (maxBound[2] ?? maxBound[3]).trim();
    return /@abilities\./i.test(other) ? null : ab;
  }
  const minBound = /^min\(\s*(?:@abilities\.(str|dex|con|int|wis|cha)\.mod\s*,\s*([^,()]+)|([^,()]+)\s*,\s*@abilities\.(str|dex|con|int|wis|cha)\.mod)\s*\)$/i.exec(trimmed);
  if (minBound) {
    const ab = (minBound[1] ?? minBound[4]).toLowerCase();
    const other = (minBound[2] ?? minBound[3]).trim();
    return /@abilities\./i.test(other) ? null : ab;
  }
  return null;
}

/**
 * Change datamodel
 *
 * @hideconstructor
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
    label: "PF1.Changes.one",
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
      operator: new fields.StringField({ blank: false, required: false }),
      target: new fields.StringField({ blank: true, required: false }),
      type: new fields.StringField({ blank: false, required: false, initial: "untyped" }),
      priority: new fields.NumberField({ required: false }),
      // Derived only fields
      value: new fields.NumberField({ required: false, persisted: false }),
      flavor: new fields.StringField({ blank: true, initial: undefined, required: false, persisted: false }),
      continuous: new fields.BooleanField({ initial: false, required: false, persisted: false }),
      builtIn: new fields.BooleanField({ initial: false, required: false, persisted: false }),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // Tuple to object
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

    const OLD_OPERATOR_MAP = { "+": "add", "=": "set", script: "add" };
    if (source.operator in OLD_OPERATOR_MAP) {
      source.operator = OLD_OPERATOR_MAP[source.operator];
    }

    return super.migrateData(source, ...args);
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
   * Get change formula part.
   *
   * @type {string}
   */
  get formulaPart() {
    const formula = this.#evaluated ? this.value : this.formula;
    return pf1.utils.formula.combineFlavor(formula, this.flavor);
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
    return [parentId, this.id].join("-");
  }

  /**
   * Whether the change is empty by checking if the fields default values haven't changed.
   *
   * @type {boolean}
   */
  get isEmpty() {
    return !this.isActive;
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
    this.flavor ||= this.document?.name.replaceAll(/\[|\]/g, "");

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

    const createIds = new Set();

    // Ensure unique IDs
    for (const d of data) {
      d._id = pf1.utils.internal.getUniqueId(parent.changes, d._id, createIds);
      createIds.add(d._id);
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

    const itemUpdate = { system: { changes: { [this.id]: _del } } };

    return item.update(itemUpdate, context);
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

    return pf1.config.buffTargets[this.category]?.deferred ?? false;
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
   * @deprecated - Remove with PF1 v13
   * @hidden
   * @category Deprecated
   */
  get source() {
    throw new Error("Change#source does not exist");
  }

  /** @type {keyof typeof pf1.config.buffTargets} */
  get category() {
    return this.target?.split(".", 1)[0]; // TODO: Cache
  }

  /**
   * @param {pf1.documents.ActorPF} actor
   */
  getSourceInfoTargets(actor) {
    if (this.isEmpty) return;

    // Return default targets
    return actor.getChangeTargets(this.target, this.type);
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
   * @param {pf1.documents.ActorPF} actor - The actor to apply the change's data to.
   * @param {string[]} [targets] - Property paths to target on the actor's data.
   * @param {object} [options] - Optional options to change the behavior of this function.
   */
  _safeApplyChange(actor, targets = null) {
    if (!this.isActive) return;

    this.reset();

    try {
      this.applyChange(actor, targets);
    }
    catch (error) {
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
    const rawNum = Number(this.formula);
    if (!Number.isNaN(rawNum)) {
      this.value = rawNum;
    }
    // Deferred value handling
    else if (this.isDeferred && RollPF.parse(this.formula).some((t) => !t.isDeterministic)) {
      this.value = RollPF.replaceFormulaData(this.formula, rollData, { missing: 0 });
    }
    // Normal
    else {
      const ownerDoc = this.document ?? this.parent;
      this.value = RollPF.safeRollSync(
        this.formula,
        rollData,
        { formula: this.formula, change: this, rollData },
        { suppressError: Boolean(ownerDoc && !ownerDoc.isOwner) },
        { maximize: true },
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

    super.reset();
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
   * @param {pf1.documents.ActorPF} actor - The actor to apply the change's data to.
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
      const overrideTarget = allOverrides[t];
      const overrideOpSet = overrideTarget?.[operator];

      // HACK: Data prep change application creates overrides; only changes meant for manual comparison lack them,
      // and those do not have to be applied to the actor.
      // This hack enables calling applyChange on Changes that are not meant to be applied, but require a call to
      // determine effective operator and/or value.
      if (!overrideOpSet) continue;
      if (!t) continue;

      const current = (overrideOpSet[this.type] ??= { value: null });
      const isSaveTotalPath = /^system\.attributes\.savingThrows\.(fort|ref|will)\.total$/.test(t);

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

          // Skip positive dodge modifiers ONLY if effective Dex denial is active (Master Spec v2.5 L1.2 Site #4)
          const dexDenied = typeof actor.getEffectiveLoseDexToAC === "function"
            ? actor.getEffectiveLoseDexToAC()
            : effectiveDenyDex(
                actor._denyDexCauses ?? collectDenyDexCauses({
                  statusIds: actor.statuses,
                  hasNonStatusLoseDexFlag: actor._nonStatusLoseDexToAC ?? Boolean(actor.changeFlags?.has?.("loseDexToAC")),
                }),
                hasUncannyDodge(actor),
              );
          if (dexDenied && value > 0 && this.type === "dodge" && this.isAC) continue;

          // Canonical Lean BonusAlgebra incremental reduction (Master Spec v2.5 L1.3 & L1.4)
          // Enforce Paizo FAQ 2015: untyped bonuses derived from the same ability modifier do not stack.
          overrideTarget._appliedOps ??= [];
          const normalizedBucket = normalizeLegacyBucketKey(this.type);
          const inferredAbilitySource = this.abilitySource ?? (
            normalizedBucket === "untyped" ? inferDirectAbilitySource(this.formula) : null
          );
          const op = {
            value,
            sourceKey: getCanonicalChangeSourceKey(this, overrideTarget._appliedOps.length),
            bonusType: normalizedBucket,
            constraints: this.constraints ?? null,
            ...(inferredAbilitySource
              ? {
                  abilitySource: inferredAbilitySource,
                  abilityDerivation: this.abilityDerivation ?? "untypedAbilityMod",
                }
              : {}),
          };

          if (isSaveTotalPath) {
            actor._pf1NextSaveReplaySegments ??= Object.create(null);
            actor._pf1NextSaveReplaySegments[t] ??= {
              targetPath: t,
              baseValue: base,
              orderedOperations: [],
              preparedTotal: base,
            };
          }

          const diff = computeIncrementalLegacyChangeDelta(t, overrideTarget._appliedOps, op);
          let newValue = base + diff;
          if (this.constraints) {
            newValue = Math.clamp(newValue, this.constraints.min ?? -Infinity, this.constraints.max ?? Infinity);
          }

          try {
            foundry.utils.setProperty(actor, t, newValue);
          }
          catch (err) {
            console.error("PF1 | Error |", t, newValue);
            throw err;
          }

          overrideTarget._appliedOps.push(op);

          if (pf1.config.stackingBonusTypes.has(this.type) || this.type === "penalty") {
            current.value ??= 0;
            current.value += diff;
          }
          else if (value > 0) {
            current.value = Math.max(current.value ?? 0, value);
          }
          else {
            current.value ??= value;
          }
          overrideTarget.value = newValue;

          if (isSaveTotalPath) {
            actor._pf1NextSaveReplaySegments[t].orderedOperations.push(op);
            actor._pf1NextSaveReplaySegments[t].preparedTotal = newValue;
          }
          break;
        }
        case "set":
          if (this.constraints) {
            value = Math.clamp(value, this.constraints.min ?? -Infinity, this.constraints.max ?? Infinity);
          }

          foundry.utils.setProperty(actor, t, value);
          // A `set` resets all additive ledger buckets for this target path (Master Spec v2.5 L1.3 & L1.4)
          overrideTarget._appliedOps = [];
          if (overrideTarget.add) {
            for (const bucket of Object.values(overrideTarget.add)) {
              if (bucket && typeof bucket === "object") bucket.value = null;
            }
          }
          current.value = value;
          overrideTarget.value = value;

          if (isSaveTotalPath) {
            actor._pf1NextSaveReplaySegments ??= Object.create(null);
            actor._pf1NextSaveReplaySegments[t] = {
              targetPath: t,
              baseValue: value,
              orderedOperations: [],
              preparedTotal: value,
            };
          }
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
   * @see {@link pf.documents.ActorPF#getChangeTargets}
   * @param {pf1.documents.ActorPF} actor - Actor instance
   * @returns {Array<string>} - Valid targets for this change on specified actor
   */
  getTargets(actor) {
    if (this.isEmpty) return [];

    // TODO: Cache the result. It's not going to change
    return actor.getChangeTargets(this.target, this.type, this.value);
  }

  /**
   * @category Document
   * @param source
   */
  static pruneData(source) {
    // Null/zero priority is pointless
    if (source.priority === null) delete source.priority;
    if (source.priority === 0) delete source.priority;

    if (source.operator === "add") delete source.operator;

    delete source.value;
  }
}

/**
 * Memory only Change that allows more data.
 *
 * Until core supports persisted:false having data
 * - https://github.com/foundryvtt/foundryvtt/issues/14389
 */
export class MetaChange extends Change {
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      value: new fields.NumberField({ required: false }),
      flavor: new fields.StringField({ blank: true, initial: undefined, required: false }),
      continuous: new fields.BooleanField({ initial: false, required: false }),
      builtIn: new fields.BooleanField({ initial: false, required: false }),
    };
  }
}
