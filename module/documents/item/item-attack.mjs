import { ItemPF } from "./item-pf.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Attack item
 *
 * Non-specific combat related actions. Mainly used to populate the combat tab.
 */
export class ItemAttackPF extends ItemPF {
  /**
   * Creates attack from provided item.
   *
   * @deprecated
   * @remarks - Only supports weapon item type.
   * @param {Item} item - Source item
   * @throws {Error} - On unsupported type
   * @returns {object} - Attack item data
   */
  static fromItem(item) {
    foundry.utils.logCompatibilityWarning("ItemAttackPF.fromItem() is deprecated in favor of AttackModel#fromItem()", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    // also pf1.models.item.AttackModel.fromItem(item)
    return CONFIG.Item.dataModels.attack.fromItem(item);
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
  } = {}) {
    const headerContent = header
      ? renderCachedTemplate("systems/pf1/templates/items/headers/attack-header.hbs", {
          ...data,
          ...(await this.getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    let bodyContent = "";
    if (body) {
      bodyContent = this.system.description.value;
      if (!bodyContent?.length) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }
    }

    return headerContent + bodyContent;
  }

  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });

    const itemData = this.system;
    labels.subType = pf1.config.attackTypes[this.subType];

    if (this.subType === "weapon") {
      // Type and subtype labels
      const wcat = itemData.weapon?.category || "simple";
      const wtype = itemData.weapon?.type || "light";

      labels.weapon ??= {};
      const cat = pf1.config.weaponTypes[wcat];
      labels.weapon.category = cat?._label;
      labels.weapon.type = cat?.[wtype];

      labels.properties = Object.entries(this.system.properties ?? {})
        .filter(([_, enabled]) => enabled)
        .map(([id]) => pf1.config.weaponProperties[id] || id);
    }

    // Add weapon groups
    if (this.system.weaponGroups?.base?.size) {
      const groups = this.system.weaponGroups.names;
      labels.weaponGroups = pf1.utils.i18n.join(groups);
    }

    // Add weapon properties as specials
    if (this.system.properties) {
      const specials = [];
      for (const [key, enabled] of Object.entries(this.system.properties)) {
        if (enabled) specials.push(pf1.config.weaponProperties[key] || key);
      }

      labels.weaponSpecials = pf1.utils.i18n.join(specials);
    }

    return labels;
  }
}
