import { ItemPhysicalPF } from "./item-physical.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Weapon item
 *
 * @deprecated
 */
export class ItemWeaponPF extends ItemPhysicalPF {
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
  } = {}) {
    const headerContent = header
      ? renderCachedTemplate("systems/pf1/templates/items/headers/attack-header.hbs", {
          ...data,
          ...(await this.getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    let bodyContent = "";
    if (body) bodyContent = identified ? this.system.description.value : this.system.description.unidentified;

    let separator = "";
    if (header && body) {
      separator = `<h3 class="description-header">${game.i18n.localize("PF1.Description")}</h3>`;
      bodyContent = `<div class="description-body">${bodyContent}</div>`;
    }

    return headerContent + separator + bodyContent;
  }

  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });

    const { weaponTypes } = pf1.config;

    // Type and subtype labels
    let wType = this.system.subType;
    const typeKeys = Object.keys(weaponTypes);
    if (!typeKeys.includes(wType)) wType = typeKeys[0];

    const wTypeInfo = weaponTypes[wType];

    let wSubtype = this.system.weaponSubtype;
    const subtypeKeys = Object.keys(wTypeInfo).filter((o) => !o.startsWith("_"));
    if (!subtypeKeys.includes(wSubtype)) wSubtype = subtypeKeys[0];

    labels.subType = wTypeInfo._label;
    labels.childType = wTypeInfo[wSubtype];

    labels.properties = Object.entries(this.system.properties ?? {})
      .filter(([_, enabled]) => enabled)
      .map(([id]) => pf1.config.weaponProperties[id] || id);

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

    // Add siege flag and size
    labels.isSiege = this.system.subType === "siege";
    labels.size = pf1.config.actorSizes[this.system.size];

    return labels;
  }

  /** @inheritDoc */
  async getChatData(options) {
    const result = await super.getChatData(options);

    if (this.system.showIdentified !== false) {
      if (result.labels.weaponSubtype) {
        const commonProps = result.properties.find((i) => i.id === "common").value;
        commonProps.push({ text: result.labels.weaponSubtype });
      }
    }

    return result;
  }
}
