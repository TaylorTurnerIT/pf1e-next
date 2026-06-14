import { ModificationComponent } from "./abstract/modification-component.mjs";

/**
 * Weapon Modification Component
 *
 * @category Item Component
 * @hideconstructor
 */
export class WeaponModComponent extends ModificationComponent {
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
