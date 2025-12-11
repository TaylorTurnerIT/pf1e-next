import { ItemPF } from "./item-pf.mjs";
import { RollPF } from "@dice/roll.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Class-like item
 *
 * For base classes, NPC classes, racial HD, and mythic paths.
 *
 * @deprecated
 */
export class ItemClassPF extends ItemPF {
  /** @override */
  static system = Object.freeze({
    ...super.system,
    hasActions: false,
    subtypeName: true,
  });

  /**
   * Hit Dice
   *
   * @deprecated
   * @type {number}
   */
  get hitDice() {
    foundry.utils.logCompatibilityWarning("ItemClassPF#hitDice is deprecated in favor of ClassMode#hitDice", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.hitDice;
  }

  /**
   * Mythic Tier
   *
   * @deprecated
   * @type {number}
   */
  get mythicTier() {
    foundry.utils.logCompatibilityWarning("ItemClassPF#mythicTier is deprecated in favor of ClassMode#mythicTier", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.mythicTier;
  }

  /** @inheritDoc */
  getLabels({ rollData, isolated } = {}) {
    const labels = super.getLabels({ rollData, isolated });

    return this.system.getLabels(labels, { rollData, isolated });
  }

  /** @inheritdoc */
  async getDescription({
    chatcard = false,
    data = {},
    rollData,
    header = true,
    body = true,
    footer = true,
    isolated = false,
  } = {}) {
    let bodyContent = "";
    if (body) {
      bodyContent = this.system.description.value;
      if (!bodyContent?.length) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }
    }

    const footerContent = footer
      ? renderCachedTemplate("systems/pf1/templates/items/footers/class-footer.hbs", {
          ...data,
          ...(await this.getDescriptionData({ rollData, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    if (body && footer) {
      bodyContent = `<div class="description-body">` + bodyContent + "</div>";
    }

    return bodyContent + footerContent;
  }

  /**
   * @inheritdoc
   */
  async getDescriptionData({ rollData, isolated = false } = {}) {
    const system = this.system;

    const context = await super.getDescriptionData({ rollData, isolated });
    rollData ||= context.rollData;

    // Hit Die / Health
    context.isMythic = this.subType === "mythic";
    if (context.isMythic) context.health = system.hd;
    else context.hitDie = game.i18n.format("PF1.DieSize", { size: system.hd });

    const collator = pf1.utils.i18n.sortCollator;

    // Class skills
    context.classSkills = [...system.classSkills]
      .map((key) => {
        const skill = this.actor?.getSkillInfo(key) ?? { name: pf1.config.skills[key]?.label || key };
        return {
          ...skill,
          key,
        };
      })
      .sort((a, b) => collator.compare(a.name, b.name));

    // Wealth
    if (system.wealth) {
      const minWealth = RollPF.safeRollSync(system.wealth, rollData, undefined, undefined, { minimize: true }).total;
      const maxWealth = RollPF.safeRollSync(system.wealth, rollData, undefined, undefined, { maximize: true }).total;
      context.wealth = {
        formula: system.wealth.replaceAll("*", "×").replaceAll("/", "÷"),
        min: minWealth,
        max: maxWealth,
        average: Math.floor((minWealth + maxWealth) / 2),
      };
    }

    // Alignment
    context.alignment = system.alignment;

    // Skills/Level
    context.skillsPerLevel = system.skillsPerLevel;

    // Weapons proficiencies
    context.weaponProficiencies = pf1.utils.i18n.join(system.weaponProf.names, "c", false);

    // Armor proficiencies
    context.armorProficiencies = pf1.utils.i18n.join(system.armorProf.names, "c", false);

    return context;
  }
}
