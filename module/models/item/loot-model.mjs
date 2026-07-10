import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * Loot item data model
 *
 * Gear, trade goods, etc.
 *
 * @hideconstructor
 */
export class LootModel extends PhysicalItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "loot",
    label: "CONFIG.Item.typeLabels.loot",
    passive: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const schema = {
      ...super.defineSchema({ subType: "misc" }),
      ...pf1.models.item.factory.resource(),
    };

    return schema;
  }

  static migrateData(source, options, ...args) {
    if (options.partial === false) {
      if (source.subType === "ammo") {
        foundry.utils.setProperty(source, "_pending.ammo", true);
      }
      if (source.extraType) {
        foundry.utils.setProperty(source, "_pending.subType", source.extraType);
      }
      if (source.recoverChance) {
        foundry.utils.setProperty(source, "_pending.recoverChance", source.recoverChance);
      }
    }

    return super.migrateData(source, options, ...args);
  }

  /** @inheritDoc */
  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.loot.${subType}.one`;
    return null;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source.extraType) delete source.extraType;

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

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.subType ||= "misc";
  }

  // SYSTEM GETTER OVERRIDES

  /** @inheritDoc */
  get isActive() {
    if (this.parent.inContainer) return false;
    if (this.hp.value <= 0) return false; // Destroyed
    if (this.quantity <= 0) return false;
    if (pf1.config.unequippableLoot.has(this.subType)) return true;
    return this.equipped === true;
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    if (this.showIdentified) {
      labels.subType = pf1.config.lootTypes[this.subType];
    }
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
    identified = false,
    placeholder = true,
    container = true,
  } = {}) {
    const headerContent
      = header && identified
        ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1/templates/items/description/attack-header.hbs", {
            ...data,
            ...(await this._getDescriptionData({ rollData, actionId, isolated })),
            chatcard: chatcard === true,
          })
        : "";

    let bodyContent = "";
    if (body) {
      bodyContent = identified ? this.description.value : this.description.unidentified;
      if (!bodyContent?.length && placeholder) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }

      if (container) {
        const elem = document.createElement("section");
        elem.classList.add("description-body");
        elem.innerHTML = bodyContent;

        if (headerContent) {
          const separator = `<h3 class="description-header">${game.i18n.localize("PF1.Description")}</h3>`;
          elem.insertAdjacentHTML("afterbegin", separator);
        }

        bodyContent = elem.outerHTML;
      }
    }

    return headerContent + bodyContent;
  }
}
