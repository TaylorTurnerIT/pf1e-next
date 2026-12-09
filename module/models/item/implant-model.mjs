import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * Implant item data model
 *
 * Cybernetics, magic tattoos, necrografts, demonic implants, piercings, etc.
 *
 * @hideconstructor
 */
export class ImplantModel extends PhysicalItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "implant",
    label: "CONFIG.Item.typeLabels.implant",
    activeState: "implanted",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "cybertech" }),
      implant: new fields.NumberField({ min: 0, integer: true, ...optional }), // Implant cost
      install: new fields.NumberField({ min: 0, integer: true, ...optional }), // Install DC
      implanted: new fields.BooleanField({ ...optional }),
      disabled: new fields.BooleanField({ ...optional }),
      slot: new fields.StringField({ ...optional }),
      nonlethal: new fields.BooleanField({ ...optional }),
      ...pf1.models.item.factory.resource(),
    };

    // Unlike other physical items, implants can not be equipped
    delete schema.equipped;

    return schema;
  }

  /**
   * @override
   * @hidden
   */
  _onCreate(data, context, userId) {
    super._onCreate(data, context, userId);

    const isMigration = context.pf1?.action === "migration";
    if (isMigration) return;

    // Simulate equipping items    {
    if (this.implanted === true && game.user.id === userId) {
      this.parent._executeScriptCalls("implant", { implanted: true });
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    const isMigration = context.pf1?.action === "migration";
    if (isMigration) return;

    if (this.implanted === true && game.user.id === userId) {
      this.parent._executeScriptCalls("implant", { implanted: false });
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    const isMigration = context.pf1?.action === "migration";
    if (isMigration) return;

    // Call 'implant' script calls
    const implanted = changed.system?.implanted;
    if (implanted !== undefined && game.user.id === userId) {
      this.parent._executeScriptCalls("implant", { implanted });
    }
  }

  /** @inheritDoc */
  _activeStateChange(changed) {
    return changed.system?.implanted;
  }

  /** @inheritDoc */
  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.implant.${subType}.one`;
    return null;
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.implanted ??= false;
    this.slot ??= "none";
    this.nonlethal ??= false;
    this.disabled ??= false;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (!source.implant) delete source.implant;
    if (source.install === null) delete source.install;
    if (source.implanted === false) delete source.implanted;
    if (!source.slot) delete source.slot;

    if (source.nonlethal === false) delete source.nonlethal;

    if (source.uses) {
      if (source.uses.per) {
        // Nothing
      }
      else if (source.uses.source) {
        // Nothing
      }
      else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getWeight() {
    if (!Number.isNaN(this.weight.total)) return this.weight;

    super.getWeight();

    // Implanted items weigh nothing
    if (this.implanted) {
      if (this.quantity > 1) {
        // If there's more than 1 in stack, restore part of the weight
        this.weight.total -= this.weight.one;
      }
      else {
        // Implanted items weigh nothing
        this.weight.total = 0;
      }
    }

    return this.weight;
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
    if (this.parent.inContainer) return false;
    if (this.quantity <= 0) return false;
    if (this.subType === "cybertech" && this.disabled) return false;
    return this.implanted === true;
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

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    labels.subType = pf1.config.implantTypes[this.subType];

    switch (this.subType) {
      case "cybertech":
        labels.slot = pf1.config.implantSlots.cybertech[this.slot] ?? pf1.config.implantSlots.cybertech.none;
        break;
    }

    const checkYes = '<i class="fa-solid fa-check"></i>';
    const checkNo = '<i class="fa-solid fa-times"></i>';
    labels.equipped = this.implanted ? checkYes : checkNo;
  }

  /** @inheritDoc */
  async getDescription({
    chatcard = false,
    data = {},
    actionId,
    rollData,
    header = true,
    body = true,
    isolated = false,
    placeholder = true,
    container = true,
  } = {}) {
    const headerContent = header
      ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1-next/templates/items/description/implant-header.hbs", {
          ...data,
          ...(await this._getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    let bodyContent = "";
    if (body) {
      bodyContent = this.description.value;
      if (!bodyContent?.length && placeholder) {
        const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }

      if (container) {
        const elem = document.createElement("section");
        elem.classList.add("description-body");
        elem.innerHTML = bodyContent;

        if (header) {
          const separator = `<h3 class="description-header">${_loc("PF1.Description")}</h3>`;
          elem.insertAdjacentHTML("afterbegin", separator);
        }

        bodyContent = elem.outerHTML;
      }
    }

    return headerContent + bodyContent;
  }

  /** @inheritDoc */
  async _getDescriptionData(options = {}) {
    const context = await super._getDescriptionData(options);

    context.installDC = this.install;
    context.implantation = this.implant;
    context.slot = pf1.config.implantSlots.cybertech[this.slot];

    return context;
  }
}
