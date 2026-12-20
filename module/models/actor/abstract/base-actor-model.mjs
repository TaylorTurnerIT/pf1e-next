import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

/**
 * Base Actor
 *
 * Shared by all other actors
 *
 * @abstract
 * @hideconstructor
 */
export class BaseActorModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  static defineSchema() {
    return {
      _pending: new foundry.data.fields.ObjectField({
        required: false,
        initial: undefined,
      }),
    };
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} changed
   * @param {object} context
   * @param {foundry.documents.User} user
   * @returns {boolean | void}
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

    if (changed.system && !foundry.utils.isEmpty(this._pending)) {
      // Disallow update if _pending exists and either it's not being deleted, or system isn't being force replaced
      if (!(changed.system._pending instanceof foundry.data.operators.ForcedDeletion) && !(changed.system instanceof foundry.data.operators.ForcedReplacement)) {
        console.error(
          "%s [%s] update prevented due to pending fragile migrations.",
          this.parent.name,
          this.parent.uuid,
        );
        return false;
      }
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareBaseData() {
    super.prepareBaseData();

    Object.defineProperty(this, "_pending", { enumerable: false });
  }

  /**
   * Prepare data dependent on items being ready.
   *
   * Called after embedded data is ready but before any other preparation is done to them.
   *
   * Called before {@link _prepareIntermediateData}
   *
   * @experimental
   * @internal
   * @category Extension API
   */
  _prepareDependentData() {
    this.resources = Object.create(null);

    for (const item of this.parent.items) {
      if ("uses" in item.system.schema.fields) {
        this._updateResource(item, { warnOnDuplicate: true });
      }
    }
  }

  /**
   * Prepare data after item dependent data is prepared.
   *
   * This is before changes are applied and before prepareDerivedData()
   *
   * @experimental
   * @abstract
   * @category Extension API
   */
  _prepareIntermediateData() {}

  /**
   * @hidden
   * @category Foundry API
   */
  prepareDerivedData() {}

  /**
   * @abstract
   * @category Extension API
   */
  _finalizeData() {}

  /**
   * Prepare changes specific to this actor type
   *
   * @abstract
   * @category Extension API
   * @param {pf1.models.components.Change[]} changes
   */
  _prepareChanges(changes) {}

  /**
   * Prepare data post change application.
   *
   * This is called inside prepareDerivedData()
   *
   * @abstract
   * @category Extension API
   */
  _preparePostChanges() {}

  /**
   * Prepare `actor.changeFlags` alterations.
   *
   * @abstract
   * @category Extension API
   */
  _prepareChangeFlags() {}

  /**
   * Generate generic labels.
   *
   * @abstract
   * @category Extension API
   * @returns {object}
   */
  getLabels() {}

  /**
   * Actor appropriate token size
   *
   * @abstract
   * @category Extension API
   * @returns {import("@root/config").TokenSize | void}
   */
  getTokenSize() {}

  /* ----- CRUD ----- */

  /**
   * @hidden
   * @category Foundry API
   * @param {object} changed
   * @param {object} context
   * @param {string} userId
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    if (changed.flags?.["pf1-next"]?.visionSharing ?? changed.flags?.pf1?.visionSharing) {
      this.parent._updateVision(true, true);
    }
  }

  /* ----- Change System ----- */

  /**
   * Custom change targets for this actor type
   *
   * @abstract
   * @category Extension API
   * @param {Reccord<string, pf1.models.components.ChangeTarget>} targets
   * @param {object} [options]
   * @param {pf1.documents.ActorPF} [options.actor]
   */
  static getChangeTargetOptions(targets, options) {}

  /**
   * Get target data paths for given ID
   *
   * @protected
   * @category Extension API
   * @param {string} target - Target ID
   * @param {ModifierType} [type] - Limit based on type
   * @param {number} [value] - Limit based on value
   * @returns {Array<string>}
   */
  getChangeTargets(target, type, value) {
    if (!target) throw new Error("No target");

    return pf1.utils.changes.getChangeFlat(this.parent, target, type, value);
  }

  /**
   * Initiative rolling options
   *
   * @abstract
   * @category Extension API
   * @returns {object}
   */
  getInitiativeOptions() {}

  /**
   * Alignment
   *
   * @returns {Alignment | null}
   */
  get alignment() {
    return null;
  }

  /* ----- Roll Data ----- */

  /**
   * Retrieve data used to fill in roll variables.
   *
   * @example
   * ```js
   * await new Roll("1d20 + @abilities.wis.mod[Wis]", actor.getRollData()).toMessage();
   * ```
   *
   * @override
   * @hidden
   * @category Extension API
   * @param {object} options - Additional options
   * @param {boolean} options.refresh - Refresh cache
   * @param {boolean} options.cache - Use cache. If set to false, new fresh copy is returned without caching it.
   * @returns {object} - Roll data object
   */
  getRollData(options = {}) {
    options.cache ??= true;
    options.refresh ??= false;

    const cache = this.parent._rollData?.deref();

    // Return cached data, if applicable
    const skipRefresh = options.refresh === false && cache && options.cache;

    const result = skipRefresh ? cache : pf1.utils.deepClone(this);

    pf1.utils.rollData.addStatic(result);

    // Clear certain fields if not refreshing
    if (skipRefresh === false) {
      for (const key of pf1.config.temporaryRollDataFields.actor) {
        // Cleanup has no deep paths, so we can directly delete them
        // TODO: Move this cleanup to whatever adds the data
        delete result[key];
      }
    }

    // Add combat round, if in combat
    if (game.combats?.viewed) {
      result.combat = {
        round: game.combat.round || 0,
      };
    }

    // Initialize conditions
    result.conditions = Object.create(null);
    for (const condId of this.parent.statuses) {
      result.conditions[condId] = true;
    }

    // Add denied Dex to AC as condition (Master Spec v2.5 L1.2 Site #5)
    result.conditions.loseDexToAC = typeof this.parent.getEffectiveLoseDexToAC === "function"
      ? this.parent.getEffectiveLoseDexToAC()
      : this.parent.changeFlags.has("loseDexToAC");

    return result;
  }

  augmentRollData(result) {
    // Add item dictionary/boolean flags
    result.dFlags ??= this.itemFlags.dictionary ?? {};
    result.bFlags ??= Object.fromEntries(
      Object.entries(this.itemFlags.boolean ?? {}).map(([key, { sources }]) => [key, sources.length > 0 ? 1 : 0]),
    );
  }

  /* ----- Resources ----- */

  /**
   * Update Item Resource
   *
   * @internal
   * @category Resource
   * @param {pf1.documents.ItemPF} item - the item to add to the actor's resources
   * @param {object} [options] - extra options
   * @param {boolean} [options.warnOnDuplicate] - Skips warning if item tag already exists in dictionary flags
   * @returns {boolean} True if resources were set
   */
  _updateResource(item, { warnOnDuplicate = true } = {}) {
    if (item.type === "spell") return false;
    if (item.system.uses?.source) return false; // Don't create resource for items that are inheriting charges
    if (!item.isCharged) return false;
    if (item.isSingleUse) return false;
    if (item.isPhysical) return false;

    // Ignore items that don't have tag in their schema
    if (!("tag" in item.system.schema.fields)) return;

    const tag = item.system.tag;
    if (!tag) console.error("Attempting create resource on tagless item", item);

    if (warnOnDuplicate && this.resources[tag] && this.parent.isOwner) {
      const msg = _loc("PF1.Warning.DuplicateTag", {
        actor: this.parent.uuid,
        item: item.name,
        tag,
      });
      const wrapInfo = (d) => ({ name: d.name, type: d.type, uuid: d.uuid, document: d });
      console.warn(msg, "\n", { conflicting: wrapInfo(item), prior: wrapInfo(this.resources[tag].item) });
      ui.notifications?.warn(msg, { console: false });
    }

    this.resources[tag] = new pf1.components.Resource(item);

    return true;
  }

  /**
   * Callback for when the system thinks the item is fully ready.
   *
   * @experimental
   * @abstract
   * @param {pf1.documents.ItemPF} item
   */
  _onItemReady(item) {}

  /**
   * @abstract
   * @param {string} path
   * @param {pf1.components.SourceInfo[]} sources
   */
  getSourceDetails(path, sources) {}
}
