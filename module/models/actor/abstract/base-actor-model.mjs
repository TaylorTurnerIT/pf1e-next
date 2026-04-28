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
  /**
   * @hidden
   * @category Foundry API
   */
  prepareBaseData() {
    Object.defineProperties(this, {
      _rollData: {
        value: null,
        enumerable: false,
        writable: true,
        configurable: false,
      },
    });

    this.resources = Object.create(null);
  }

  /**
   * Called by actor after items are prepared but before changes are applied
   *
   * @experimental
   * @abstract
   */
  _preparePostEmbedded() {}

  /**
   * @hidden
   * @category Foundry API
   */
  prepareDerivedData() {
    // Reset roll data cache
    // Some changes act wonky without this
    // Example: `@skills.hea.rank >= 10 ? 6 : 3` doesn't work well without this
    this._rollData = null;

    this._updateResources(true);
  }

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
  _preparePostChanges() {
    this._rollData = null; // Reset again
  }

  /**
   * Prepare data post embedded documents have been prepared.
   *
   * This is before changes and before prepareDerivedData()
   *
   * @abstract
   * @category Extension API
   */
  _prepareDependentData() {}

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

    if (changed.flags?.pf1?.visionSharing) {
      this.parent.updateVision(true, true);
    }
  }

  /* ----- Change System ----- */

  /**
   * Custom change targets for this actor type
   *
   * @abstract
   * @category Extension API
   * @returns {Array<string>}
   */
  getChangeTargets() {}

  /**
   * Initiative rolling options
   *
   * @abstract
   * @category Extension API
   * @returns {object}
   */
  getInitiativeOptions() {}

  /* ----- Roll Data ----- */

  /**
   * @abstract
   * @category Extension API
   */
  getRollData() {}

  /* ----- Resources ----- */

  /**
   * @internal
   * @param {boolean} error
   */
  _updateResources(error) {
    for (const item of this.parent.items) {
      if ("uses" in item.system.schema.fields) {
        this._updateResource(item, { warnOnDuplicate: error });
      }
    }
  }

  /**
   * Update Item Resource
   *
   * @internal
   * @category Document
   * @param {pf1.documents.item.ItemPF} item - the item to add to the actor's resources
   * @param {object} [options] - extra options
   * @param {boolean} [options.warnOnDuplicate] - Skips warning if item tag already exists in dictionary flags
   * @returns {boolean} True if resources were set
   */
  _updateResource(item, { warnOnDuplicate = true } = {}) {
    if (item.type === "spell") return false;
    if (item.links.charges) return false; // Don't create resource for items that are inheriting charges
    if (!item.isCharged) return false;
    if (item.isSingleUse) return false;
    if (item.isPhysical) return false;

    // Ignore items that don't have tag in their schema
    if (!("tag" in item.system.schema.fields)) return;

    const tag = item.system.tag;
    if (!tag) console.error("Attempting create resource on tagless item", item);

    if (warnOnDuplicate && this.resources[tag] && this.parent.isOwner) {
      const msg = game.i18n.format("PF1.Warning.DuplicateTag", {
        actor: this.parent.uuid,
        item: item.name,
        tag,
      });
      const wrapInfo = (d) => ({ name: d.name, type: d.type, uuid: d.uuid, document: d });
      console.warn(msg, "\n", { conflicting: wrapInfo(item), prior: wrapInfo(this.resources[tag].item) });
      ui.notifications?.warn(msg, { console: false });
    }

    this.resources[tag] = new pf1.documents.actor.components.Resource(item);

    return true;
  }

  /**
   * Callback for when the system thinks the item is fully ready.
   *
   * @experimental
   * @abstract
   * @param {pf1.documents.item.ItemPF} item
   */
  _onItemReady(item) {
    this._updateResource(item, { warnOnDuplicate: false });
  }

  /**
   * @todo REMOVE BEFORE RELEASE
   * @deprecated
   * @returns {this}
   */
  get system() {
    console.error("INVALID SYSTEM ACCESS IN TYPEDATAMODEL");
    return this;
  }

  /**
   *
   * @abstract
   * @param {*} path
   * @returns
   */
  getSourceDetails(path) {
    return [];
  }
}
