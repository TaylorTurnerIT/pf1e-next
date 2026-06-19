import { BaseModification } from "./abstract/base-modification.mjs";

/**
 * Basic Modification
 *
 * @category Item Modification
 * @hideconstructor
 */
export class BasicModification extends BaseModification {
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
