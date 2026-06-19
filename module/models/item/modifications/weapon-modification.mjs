import { PhysicalModification } from "./abstract/physical-modification.mjs";

/**
 * Weapon Modification
 *
 * @category Item Modification
 * @hideconstructor
 */
export class WeaponModification extends PhysicalModification {
  static metadata = Object.freeze({
    ...super.metadata,
    type: "weapon",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      ...super.defineSchema(),
    };
  }
}
