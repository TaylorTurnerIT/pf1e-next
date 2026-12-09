import { PhysicalModification } from "./abstract/physical-modification.mjs";

/**
 * Armor Modification
 *
 * @category Item Modification
 * @hideconstructor
 */
export class ArmorModification extends PhysicalModification {
  /** @inheritDoc */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "armor",
  });

  /** @inheritDoc */
  static TEMPLATE = "systems/pf1-next/templates/apps/modification-editor/armor-modification.hbs";

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    return {
      ...super.defineSchema(),
      maxDex: new fields.NumberField({ integer: true }),
      acp: new fields.NumberField({ integer: true }),
      ac: new fields.NumberField({ integer: true }),
    };
  }

  /** @inheritDoc */
  getLabels() {
    const labels = super.getLabels();

    const formatter = new Intl.NumberFormat(game.i18n.lang, { signDisplay: "always" }).format;

    labels.tags.unshift(
      { label: "PF1.AC.Abbr", value: formatter(this.ac), id: "ac" },
      { label: "PF1.ACP.Abbr", value: formatter(this.acp), id: "acp" },
      { label: "PF1.MaxDex.Abbr", value: formatter(this.maxDex), id: "maxdex" },
    );

    return labels;
  }
}
