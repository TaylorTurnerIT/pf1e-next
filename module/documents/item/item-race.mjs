import { ItemPF } from "./item-pf.mjs";

/**
 * Race item
 *
 * @deprecated
 */
export class ItemRacePF extends ItemPF {
  /**
   * @override
   */
  static system = Object.freeze({
    ...super.system,
    hasIdentifier: false,
    hasActions: false,
  });
}
