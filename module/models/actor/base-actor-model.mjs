import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { getSourceInfo } from "@actor/utils/apply-changes.mjs";

/**
 * Base Actor
 *
 * Shared by all other actors
 *
 * @hideconstructor
 */
export class BaseActorModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  prepareBaseData() {
    this.resources ??= {};
  }

  /**
   * Prepare changes specific to this actor type
   *
   * @abstract
   * @param {pf1.components.ItemChange[]} changes
   */
  _prepareChanges(changes) {}

  /**
   * Prepare data post change application.
   *
   * @abstract
   */
  preparePostChanges() {}

  /**
   * Prepare data post embedded documents have been prepared.
   *
   * This is before changes and before prepareDerivedData()
   *
   * @abstract
   */
  prepareDependentData() {}

  /**
   * Prepare `actor.changeFlags` alterations.
   *
   * @category Document
   * @abstract
   */
  _prepareChangeFlags() {}

  /**
   * Generate generic labels.
   */
  getLabels() {}

  /**
   * Actor appropriate token size
   *
   * @abstract
   * @returns {import("@root/config").TokenSize | void}
   */
  getTokenSize() {}

  /* ----- CRUD ----- */

  /**
   * @hidden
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
}
