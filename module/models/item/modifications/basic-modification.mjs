import { BaseModification } from "./abstract/base-modification.mjs";

/**
 * Basic Modification
 *
 * @category Item Modification
 * @hideconstructor
 */
export class BasicModification extends BaseModification {
  /** @inheritDoc */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "basic",
  });

  /** @inheritDoc */
  static TEMPLATE = "systems/pf1-next/templates/apps/modification-editor/basic-modification.hbs";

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
