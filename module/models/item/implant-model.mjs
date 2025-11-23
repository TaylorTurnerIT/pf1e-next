import { PhysicalItemModel } from "./physical-item-model.mjs";

export class ImplantModel extends PhysicalItemModel {
  static metadata = Object.freeze({
    ...super.metadata,
    type: "implant",
    label: "CONFIG.Item.typeLabels.implant",
    activeState: "implanted",
  });

  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      implant: new fields.NumberField({ min: 0, integer: true, ...optional }), // Implant cost
      install: new fields.NumberField({ min: 0, integer: true, ...optional }), // Install DC
      implanted: new fields.BooleanField({ ...optional }),
      slot: new fields.StringField({ ...optional }),
      ...pf1.models.item.factory.resource(),
    };

    // Unlike other physical items, implants can not be equipped
    delete schema.equipped;

    return schema;
  }

  /** @override */
  _onCreate(data, context, userId) {
    super._onCreate(data, context, userId);

    // Simulate equipping items    {
    if (this.implanted === true) {
      this.parent.executeScriptCalls("implant", { implanted: true });
    }
  }

  /**
   * @internal
   * @override
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    if (game.users.get(userId)?.isSelf) {
      if (this.implanted === true) {
        this.parent.executeScriptCalls("implant", { implanted: false });
      }
    }
  }

  /**
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    // Call 'implant' script calls
    const implanted = changed.system?.implanted;
    if (implanted != null) {
      this.parent.executeScriptCalls("implant", { implanted });
    }
  }

  /** @inheritDoc */
  _activeStateChange(changed) {
    return changed.system?.implanted;
  }

  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.implant.${subType}.Single`;
    return null;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "cybertech";

    this.implanted ??= false;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (!source.implant) delete source.implant;
    if (source.install === null) delete source.install;
    if (source.implanted === false) delete source.implanted;
    if (!source.slot) delete source.slot;

    if (source.uses) {
      if (source.uses.per) {
        // Nothing
      } else if (source.uses.source) {
        // Nothing
      } else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  prepareWeight() {
    super.prepareWeight();

    // Implanted items weigh nothing
    const weight = this.weight;
    if (this.implanted) {
      // Implanted items weigh nothing
      weight.total = 0;
      weight.converted.total = 0;

      // If there's more than 1 in stack, restore part of the weight
      if (this.quantity > 1) {
        // Partial duplication from base physical item
        const baseWeight = weight.value * this.getWeightMultiplier();
        weight.total = baseWeight * (this.quantity - 1);
        weight.converted.total = pf1.utils.convertWeight(weight.total);
      }
    }
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  adjustContained() {
    // Everything in containers count as carried
    this.carried = true;

    // Auto-unimplant
    this.implanted = false;
  }

  // ACTIVE STATE HANDLING

  /** @inheritDoc */
  get isActive() {
    if (this.quantity <= 0) return false;
    if (this.subType === "cybertech" && this.disabled) return false;
    return this.implanted || false;
  }

  /**
   * Determines if the item implanted.
   *
   * @inheritDoc
   */
  get activeState() {
    return this.implanted || false;
  }

  /** @inheritDoc */
  async setActive(active, context) {
    return this.parent.update({ "system.implanted": active }, context);
  }
}
