import { ItemPhysicalPF } from "./item-physical.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Equipment item
 *
 * Armor, shields, wondrous items, etc.
 *
 * @deprecated
 */
export class ItemEquipmentPF extends ItemPhysicalPF {
  /** @inheritDoc */
  async getDescriptionData(options = {}) {
    const context = await super.getDescriptionData(options);

    const system = this.system;
    const masterwork = system.masterwork ?? false;
    const armor = system.armor ?? {};

    // Change flags from actor or item
    const flags = this.actor?.changeFlags ?? new Set();
    if (!this.actor) {
      for (const f of this.system.changeFlags) {
        flags.add(f);
      }
    }

    const isArmor = this.subType === "armor";
    const isShield = this.subType === "shield";

    let speed;

    if (isArmor) {
      /** @type {ActorPF} */
      const actor = this.actor ?? game.user.character;
      speed = actor?.system.attributes?.speed?.land?.unhindered ?? 30;
      if (speed === 0 && !this.actor) speed = 30; // Reset to default

      if (this.system.equipmentSubtype === "mediumArmor" && flags.mediumArmorFullSpeed !== true)
        speed = pf1.documents.actor.ActorPF.getReducedMovementSpeed(speed);
      else if (this.system.equipmentSubtype === "heavyArmor" && flags.heavyArmorFullSpeed !== true)
        speed = pf1.documents.actor.ActorPF.getReducedMovementSpeed(speed);
    }

    const isIdentified = this.system.showIdentified !== false;

    let acBonus = armor.value ?? 0;
    if (isIdentified) acBonus += armor.enh ?? 0;

    context.armor = {
      bonus: acBonus,
      maxDex: armor.dex,
      maxDexActive: Number.isNumeric(armor.dex),
      acp: -Math.max(0, (armor.acp ?? 0) + (masterwork ? -1 : 0)),
      speed: pf1.utils.convertDistance(speed)[0],
    };

    context.asf = system.spellFailure ?? 0;

    context.isArmor = isArmor;
    context.isShield = isShield;
    context.isArmorLike = isArmor || isShield;
    context.unit = pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;

    // Clear armor data if nothing was added
    if (!context.armor.bonus && !context.armor.maxDexActive && !context.armor.acp && !context.isArmorLike) {
      delete context.armor;
    }

    if (isIdentified && this.system.cl > 0) {
      const school = this.system.school || this.system.defaultSchool;
      const strength = this.auraStrength;
      context.aura = {
        cl: this.system.cl,
        school: pf1.config.spellSchools[school] || school,
        strength,
        label: pf1.config.auraStrengths[strength],
      };
    }

    return context;
  }

  /**
   * @inheritDoc
   */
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
      ? renderCachedTemplate("systems/pf1/templates/items/headers/equipment-header.hbs", {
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
}
