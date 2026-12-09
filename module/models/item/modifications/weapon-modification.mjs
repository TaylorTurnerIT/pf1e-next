import { PhysicalModification } from "./abstract/physical-modification.mjs";

/**
 * Weapon Modification
 *
 * @category Item Modification
 * @hideconstructor
 */
export class WeaponModification extends PhysicalModification {
  /** @inheritDoc */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "weapon",
  });

  /** @inheritDoc */
  static TEMPLATE = "systems/pf1-next/templates/apps/modification-editor/weapon-modification.hbs";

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
