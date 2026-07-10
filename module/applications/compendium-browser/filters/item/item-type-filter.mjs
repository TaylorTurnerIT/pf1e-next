import { CheckboxFilter } from "../checkbox.mjs";

export class ItemTypeFilter extends CheckboxFilter {
  static id = "type";
  static label = "PF1.Type";
  static indexField = "type";
  static types = ["weapon", "equipment", "consumable", "container", "loot", "implant", "ammo"];

  /** @inheritDoc */
  prepareChoices() {
    this.choices = new foundry.utils.Collection(
      [
        { key: "weapon", label: game.i18n.localize("TYPES.Item.weapon") },
        { key: "equipment", label: game.i18n.localize("TYPES.Item.equipment") },
        { key: "consumable", label: game.i18n.localize("TYPES.Item.consumable") },
        { key: "container", label: game.i18n.localize("TYPES.Item.container") },
        { key: "loot", label: game.i18n.localize("PF1.Misc.Label") },
        { key: "implant", label: game.i18n.localize("TYPES.Item.implant") },
        { key: "ammo", label: game.i18n.localize("TYPES.Item.ammo") },
      ].map((choice) => [choice.key, choice]),
    );
  }
}
