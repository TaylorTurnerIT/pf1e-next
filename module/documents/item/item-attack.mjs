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
   * @returns {AttackData} - Attack item data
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
}
