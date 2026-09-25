import { ItemPF } from "./item-pf.mjs";

export class ItemSpellcastingPF extends ItemPF {
  /** @override */
  static system = Object.freeze({
    ...super.system,
    hasIdentifier: true,
    hasActions: false,
  });

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();
  }

  /** @override */
  getDescription() {
    return "";
  }
}
