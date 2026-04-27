import { Registry, RegistryEntry } from "./base-registry.mjs";

const fields = foundry.data.fields;

/**
 * A single script call category/trigger.
 *
 * @group Script Calls
 */
export class ScriptCallCategory extends RegistryEntry {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    return {
      ...super.defineSchema(),
      itemTypes: new fields.SetField(new fields.StringField({ blank: false, required: true })),
      info: new fields.StringField({ required: true, blank: false }, { localize: true }),
      cancelable: new fields.BooleanField({ initial: false }), // shared.reject work with this
    };
  }
}

/**
 * The singleton registry of Script Calls/trigger events.
 * At runtime this registry is accessible as `pf1.registry.scriptCalls`.
 *
 * @see {@link Registry}
 * @see {@link ScriptCallCategory}
 * @group Script Calls
 * @extends {Registry<ScriptCallCategory>}
 */
export class ScriptCalls extends Registry {
  /** @inheritdoc */
  static model = ScriptCallCategory;

  /** @inheritdoc */
  static _defaultData = /** @type {const} */ ({
    // Use
    use: {
      itemTypes: ["attack", "buff", "feat", "loot", "equipment", "implant", "consumable", "spell", "weapon"],
      name: "PF1.ScriptCalls.use.Name",
      info: "PF1.ScriptCalls.use.Info",
      cancelable: true,
    },
    // Post-Use
    postUse: {
      itemTypes: ["attack", "buff", "feat", "loot", "equipment", "implant", "consumable", "spell", "weapon"],
      name: "PF1.ScriptCalls.postUse.Name",
      info: "PF1.ScriptCalls.postUse.Info",
    },
    // Equip
    equip: {
      itemTypes: ["weapon", "equipment", "loot"],
      name: "PF1.ScriptCalls.equip.Name",
      info: "PF1.ScriptCalls.equip.Info",
    },
    // Implant
    implant: {
      itemTypes: ["implant"],
      name: "PF1.ScriptCalls.implant.Name",
      info: "PF1.ScriptCalls.implant.Info",
    },
    // Toggle
    toggle: {
      itemTypes: ["buff", "feat"],
      name: "PF1.ScriptCalls.toggle.Name",
      info: "PF1.ScriptCalls.toggle.Info",
    },
    // Change Quantity
    changeQuantity: {
      itemTypes: ["loot", "equipment", "weapon", "implant", "consumable", "container"],
      name: "PF1.ScriptCalls.changeQuantity.Name",
      info: "PF1.ScriptCalls.changeQuantity.Info",
    },
    // Change Level
    changeLevel: {
      itemTypes: ["buff", "class"],
      name: "PF1.ScriptCalls.changeLevel.Name",
      info: "PF1.ScriptCalls.changeLevel.Info",
    },
  });
}

/**
 * {@inheritDoc ScriptCalls}
 *
 * @group Script Calls
 * @type {ScriptCalls}
 */
export let scriptCalls;
