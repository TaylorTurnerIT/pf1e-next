import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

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
   * @abstract
   */
  _finalizeData() {}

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
   * This is called inside prepareDerivedData()
   *
   * @abstract
   */
  _preparePostChanges() {}

  /**
   * Prepare data post embedded documents have been prepared.
   *
   * This is before changes and before prepareDerivedData()
   *
   * @abstract
   */
  _prepareDependentData() {}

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
