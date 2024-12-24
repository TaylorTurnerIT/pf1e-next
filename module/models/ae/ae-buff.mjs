import { AEBaseModel } from "./ae-base.mjs";

/**
 * Buff tracking Active Effect.
 *
 * Active Effect type: `buff`
 */
export class AEBuffModel extends AEBaseModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      ...super.defineSchema(),
      // Nothing here yet
    };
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
    return this.parent?.parent instanceof Item;
  }
}
