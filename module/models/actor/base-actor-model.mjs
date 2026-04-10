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
   * @category Extension API
   */
  _finalizeData() {}

  /**
   * Prepare changes specific to this actor type
   *
   * @abstract
   * @category Extension API
   * @param {pf1.components.ItemChange[]} changes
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
   * @category Foundry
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
}
