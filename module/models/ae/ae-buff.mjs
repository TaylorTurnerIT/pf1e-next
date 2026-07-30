import { AEBaseModel } from "./ae-base.mjs";

/**
 * Buff tracking Active Effect.
 *
 * Active Effect type: `buff`
 */
export class AEBuffModel extends AEBaseModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      // Nothing here yet
    };
  }

  /**
   * @override
   * @hidden
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    // Tracker does not support disabling
    if (data.disabled) this.parent.updateSource({ disabled: false });
  }

  /**
   * @override
   * @hidden
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    // Buff trackers do not support disabling themselves.
    delete changed.disabled;
  }

  /**
   * @override
   * @hidden
   */
  async _preDelete(context, user) {
    await super._preDelete(context, user);

    // Tracker AE can not be deleted while parent item is active
    if (this.item?.isActive) return false;
  }

  /**
   * Is this item tracking AE
   *
   * @remarks
   * - There should be only one AE with this true per item.
   *
   * @type {boolean}
   */
  get isTracker() {
    // This being false is an error of some kind.
    return !!this.item;
  }

  prepareBaseData() {
    super.prepareBaseData();

    if (pf1.settings.hideConditions) {
      this.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER;
    }
  }
}
