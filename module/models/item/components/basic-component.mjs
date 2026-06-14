import { BaseComponent } from "./abstract/base-component.mjs";

/**
 * Basic Component
 *
 * @category Item Component
 * @hideconstructor
 */
export class BasicComponent extends BaseComponent {
  static metadata = Object.freeze({
    ...super.metadata,
    type: "basic",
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
