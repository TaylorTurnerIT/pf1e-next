import { ItemPF } from "./item-pf.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Feature item
 *
 * Class features, feats, traits, templates, racial traits, etc.
 */
export class ItemFeatPF extends ItemPF {
  /** @inheritDoc */
  static system = Object.freeze({ ...super.system, subtypeName: true });

  /**
   * @internal
   * @override
   * @param {object} context - Context
   * @param {User} userId - Triggering user ID
   */
  _onDelete(context, userId) {
    super._onDelete(context, userId);

    if (game.users.get(userId)?.isSelf) {
      if (this.isActive) {
        this.executeScriptCalls("toggle", { state: false });
      }
    }
  }

  /** @inheritDoc */
  _activeStateChange(changed) {
    const active = changed.system?.disabled;
    if (active !== undefined) return !active;
  }

  /** @inheritDoc */
  async setActive(active, context) {
    return this.update({ "system.disabled": !active }, context);
  }

  /** @inheritDoc */
  get isActive() {
    return this.system.disabled !== true;
  }

  /** @inheritDoc */
  getLabels({ actionId, rollData } = {}) {
    const labels = super.getLabels({ actionId, rollData });
    /** @type {{subType: FeatTypes, abilityType: AbilityTypes}} */
    const { subType, abilityType } = this.system;

    labels.subType = pf1.config.featTypes[subType];
    labels.featType = pf1.config.featTypes[subType];

    labels.abilityType = pf1.config.abilityTypes[this.system.abilityType]?.short;
    if (this.subType === "trait") {
      labels.traitType = pf1.config.traitTypes[this.system.traitType];
    } else if (this.subType === "racial") {
      labels.raceType = pf1.config.raceTypes[this.system.traitType];
      labels.traitCategory = pf1.config.racialTraitCategories[this.system.traitCategory];
    }

    // Ability type
    if (abilityType && abilityType !== "none") {
      labels.abilityType = pf1.config.abilityTypes[abilityType].short;
      labels.abilityTypeLong = pf1.config.abilityTypes[abilityType].long;
    } else if (labels.abilityType) {
      delete labels.abilityType;
    }

    // Subtype specific data
    if (subType === "template") {
      labels.acquired = this.system.acquired ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
      labels.inherited = this.system.inherited ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
      labels.simpleTemplate = this.system.simple ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
      labels.usableWithSummons = this.system.summons ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No");
    }

    return labels;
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

  /**
   * @inheritdoc
   */
  async getDescriptionData(options = {}) {
    const defaultAction = this.defaultAction;

    options.rollData ??= defaultAction?.getRollData() ?? this.getRollData();
    const context = await super.getDescriptionData(options);
    context.labels = this.getLabels(options);
    context.system = this.system;

    return context;
  }

  /** @inheritDoc */
  _addTypeRollData(result) {
    // Add fake CL based on associated class level or HD
    result.cl = result.class?.level || result.attributes?.hd?.total;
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
