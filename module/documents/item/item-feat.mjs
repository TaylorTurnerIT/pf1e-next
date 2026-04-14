import { ItemPF } from "./item-pf.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Feature item
 *
 * Class features, feats, traits, templates, racial traits, etc.
 *
 * @deprecated
 */
export class ItemFeatPF extends ItemPF {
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
    let headerContent = header
      ? renderCachedTemplate("systems/pf1/templates/items/headers/effect-header.hbs", {
          ...data,
          ...(await this.getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    if (this.system.subType === "template") {
      headerContent += header
        ? renderCachedTemplate("systems/pf1/templates/items/headers/template-header.hbs", {
            ...data,
            ...(await this.getDescriptionData({ rollData, actionId, isolated })),
            chatcard: chatcard === true,
          })
        : "";
    }

    let bodyContent = "";
    if (body) {
      bodyContent = this.system.description.value;
      if (!bodyContent?.length) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }
    }

    let separator = "";
    if (header && body) {
      separator = `<h3 class="description-header">${game.i18n.localize("PF1.Description")}</h3>`;
      bodyContent = `<div class="description-body">${bodyContent}</div>`;
    }

    return headerContent + separator + bodyContent;
  }

  /** @inheritDoc */
  async getDescriptionData(options = {}) {
    const defaultAction = this.defaultAction;

    options.rollData ??= defaultAction?.getRollData() ?? this.getRollData();
    const context = await super.getDescriptionData(options);
    context.labels = this.getLabels(options);
    context.system = this.system;

    return context;
  }

  /** @inheritDoc */
  async getChatData(options) {
    const result = await super.getChatData(options);

    const commonProps = result.properties.find((i) => i.id === "common").value;

    // Add ability type label
    if (result.labels.abilityType) {
      commonProps.push({ text: result.labels.abilityType });
    }

    return result;
  }
}
