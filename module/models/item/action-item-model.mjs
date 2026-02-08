import { BaseItemModel } from "./base-item-model.mjs";

/**
 * Basic Item model with actions and related data
 *
 * @hideconstructor
 */
export class ActionItemModel extends BaseItemModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema(initialData) {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(initialData),
      showInQuickbar: new fields.BooleanField({ ...optional }),
      showInCombat: new fields.BooleanField({ ...optional }),
      // TODO: Convert to notes.effect and notes.footer
      effectNotes: new fields.ArrayField(new fields.HTMLField({ required: false, initial: undefined }), {
        required: false,
        initial: undefined,
      }),
      attackNotes: new fields.ArrayField(new fields.HTMLField({ required: false, initial: undefined }), {
        required: false,
        initial: undefined,
      }),
      // TODO: Convert to TOF
      actions: new fields.ArrayField(new fields.EmbeddedDataField(pf1.components.Action), { required: false }),
    };

    return schema;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.actions ??= [];

    if ("ammo" in this.schema.fields) {
      this.ammo ??= {};
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (source.showInCombat === false) delete source.showInCombat;

    // Actions
    if (source.actions?.length) {
      for (const act of source.actions) {
        pf1.components.Action.pruneData(act);
      }
    } else {
      delete source.actions;
    }

    if (!source.effectNotes?.length) delete source.effectNotes;
    if (!source.attackNotes?.length) delete source.attackNotes;

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  prepareDependentData(final = false) {
    // Some inheritors do undo this class (e.g. ammo)
    if (final && "actions" in this.schema.fields) {
      for (const action of this.parent.actions) {
        action.prepareDependentData();
      }
    }
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * @abstract
   * @param {boolean} [_weapon=true] - Get proficiency as a weapon. Armor otherwise.
   * @returns {boolean} - Whether or not the owner of the item is proficient.
   * @throws {Error} - If item type does not support proficiency.
   * @since PF1 v10
   */
  getProficiency(_weapon = true) {
    throw new Error(`Item type ${this.constructor.type} has no concept of proficiency`);
  }

  /**
   * Is the owning actor proficiency at using this as weapon.
   *
   * @abstract
   * @type {boolean}
   * @since PF1 v10
   */
  get isProficient() {
    return true;
  }

  /**
   * Base material
   *
   * @type {string|null}
   */
  get baseMaterial() {
    return this.material?.base?.value || null;
  }

  /**
   * The item's actual material.
   *
   * @type {string|null}
   */
  get normalMaterial() {
    return this.material?.normal?.value || this.baseMaterial;
  }

  /**
   * The item's material addons.
   *
   * @type {Set<string>}
   */
  get addonMaterial() {
    return this.material?.addon || new Set();
  }
}
