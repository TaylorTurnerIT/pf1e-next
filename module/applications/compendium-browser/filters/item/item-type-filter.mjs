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
        { key: "weapon", label: _loc("TYPES.Item.weapon") },
        { key: "equipment", label: _loc("TYPES.Item.equipment") },
        { key: "consumable", label: _loc("TYPES.Item.consumable") },
        { key: "container", label: _loc("TYPES.Item.container") },
        { key: "loot", label: _loc("PF1.Misc.Label") },
        { key: "implant", label: _loc("TYPES.Item.implant") },
        { key: "ammo", label: _loc("TYPES.Item.ammo") },
      ].map((choice) => [choice.key, choice]),
    );
  }
}
