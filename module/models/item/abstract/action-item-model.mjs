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
    // Do not add schema for items that don't actually inherit from this
    // Some physical items do not have actions but they inherit from this
    if (initialData.action === false) return super.defineSchema(initialData);

    const { fields } = foundry.data;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(initialData),
      showInQuickbar: new fields.BooleanField({ ...optional }),
      showInCombat: new fields.BooleanField({ ...optional }),
      notes: new fields.TypedObjectField(
        new fields.SchemaField({
          text: new fields.HTMLField(),
          type: new fields.StringField({ choices: ["footer", "effect"], initial: "footer" }),
        }),
        { ...optional },
      ),
      actions: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.models.components.Action), {
        required: false,
      }),
    };

    return schema;
  }

  static migrateData(source, ...args) {
    // Added with PF1 vNEXT
    // attackNotes & effectNotes to singular notes record
    if (source.notes === undefined && (source.attackNotes?.length || source.effectNotes?.length)) {
      source.notes = {};

      for (const text of source.attackNotes ?? []) {
        pf1.utils.internal.addWithUniqueId(source.notes, { text, type: "footer" });
      }
      for (const text of source.effectNotes ?? []) {
        pf1.utils.internal.addWithUniqueId(source.notes, { text, type: "effect" });
      }

      foundry.utils.setProperty(source, "_pending.notes", true);
    }

    // @since PF1 vNEXT
    // Convert Array<Action> to Record<string,Action>
    if (Array.isArray(source.actions)) {
      const actions = {};
      let sort = 0;
      for (const action of source.actions) {
        action.sort = sort;
        sort += CONST.SORT_INTEGER_DENSITY;

        action._id = pf1.utils.internal.addWithUniqueId(actions, action, 8);
      }
      source.actions = actions;
      foundry.utils.setProperty(source, "_pending.actions", true);
    }

    return super.migrateData(source, ...args);
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    if ("actions" in this.schema.fields) {
      this.actions ??= {};
    }
    if ("notes" in this.schema.fields) {
      this.notes ??= {};
    }
    if ("ammo" in this.schema.fields) {
      this.ammo ??= {};
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (source.showInCombat === false) delete source.showInCombat;

    // Actions
    if (source.actions) {
      if (foundry.utils.isEmpty(source.actions)) {
        delete source.actions;
      }
      else {
        for (const act of Object.values(source.actions)) {
          pf1.models.components.Action.pruneData(act);
        }
      }
    }

    if (source.notes) {
      if (foundry.utils.isEmpty(source.notes)) delete source.notes;
    }

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  _finalizeData() {
    super._finalizeData();

    // Some inheritors do undo this class (e.g. ammo)
    if ("actions" in this.schema.fields) {
      for (const action of this.parent.actions) {
        action._prepareDependentData();
      }
    }
  }

  // MODEL OVERRIDES

  /** @inheritDoc */
  async _recharge(updateData, options) {
    await super._recharge(updateData, options);

    if ("actions" in this.schema.fields) {
      this._rechargeActions(updateData, options);
    }
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * Update action limited uses
   *
   * {@inheritDoc ItemPF.recharge}
   *
   * TODO: Move this to the action itself.
   *
   * @protected
   * @param {object} updateData
   * @param {object} options - Options
   * @param {string} [options.period] - Recharge only if matching this time period
   * @param {boolean} options.exact - Exact time period only
   * @param {object} [options.rollData] - Roll data
   */
  _rechargeActions(updateData, { period, exact, rollData } = {}) {
    if (!("actions" in this.schema.fields)) return;
    if (foundry.utils.isEmpty(this.actions)) return;

    const actionUpdate = {};

    for (const [id, action] of Object.entries(this.actions)) {
      // TODO: Move this handling to the action itself.
      const max = action.uses?.self?.max ?? 0;
      if (!(max > 0)) continue;

      const uses = action.uses?.self;
      const per = uses?.per;
      if (!per) continue;

      if (["charges"].includes(uses.per)) {
        continue;
      }
      else if (pf1.config.limitedUsePeriodOrder.includes(period) && !exact) {
        // Recharge lesser time periods when using inexact matching
        const idx = pf1.config.limitedUsePeriodOrder.indexOf(period);
        const validPeriods = pf1.config.limitedUsePeriodOrder.slice(0, idx + 1);
        if (!validPeriods.includes(per)) continue;
      }

      if (uses.value < max) {
        actionUpdate[id] = { uses: { self: { value: max } } };
      }
    }

    if (foundry.utils.isEmpty(actionUpdate)) return;

    updateData.actions = actionUpdate;
  }

  _refreshDerivedData() {
    if ("uses" in this.schema.fields)
      this._updateMaxUses();
  }

  /**
   * @abstract
   * @param {boolean} [_weapon=true] - Get proficiency as a weapon. Armor otherwise.
   * @throws {Error} - If item type does not support proficiency.
   * @returns {boolean} - Whether or not the owner of the item is proficient.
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
   * @type {string | null}
   */
  get baseMaterial() {
    return this.material?.base?.value || null;
  }

  /**
   * The item's actual material.
   *
   * @type {string | null}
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

  /**
   * @deprecated Use {@link notes} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @returns {Array<NoteEntry>}
   */
  get attackNotes() {
    foundry.utils.logCompatibilityWarning(
      "ActionItemModel#attackNotes is deprecated in favor of ActionItemModel#notes",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return Object.values(this.notes)
      .filter((n) => n.type === "footer")
      .map((n) => n.text);
  }

  /**
   * @deprecated - Use {@link notes} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated - use ActionItemModel#notes instead
   * @returns {Array<NoteEntry>}
   */
  get effectNotes() {
    foundry.utils.logCompatibilityWarning(
      "ActionItemModel#effectNotes is deprecated in favor of ActionItemModel#notes",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );
    return Object.values(this.notes)
      .filter((n) => n.type === "effect")
      .map((n) => n.text);
  }
}
