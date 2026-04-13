import { ItemPF } from "./item-pf.mjs";
import { RollPF } from "@dice/roll.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Spell item
 *
 * @deprecated
 */
export class ItemSpellPF extends ItemPF {
  /**
   * @override
   * @inheritDoc
   */
  static system = Object.freeze({
    ...super.system,
    hasIdentifier: false,
    hasChanges: false,
  });

  /** @inheritDoc */
  getConditionalTargets(targets) {
    super.getConditionalTargets(targets);

    // Add Caster Level target
    targets.push({
      id: "cl",
      label: game.i18n.localize("PF1.CasterLevel.Label"),
      simple: true,
      sort: (targets.find((e) => e.id === "dc").sort ?? 5_000) + 100, // Sort after DC
    });

    const charges = targets.find((t) => t.id === "charges");

    // Relabel for spellpoints
    if (this.system.usesSpellPoints) charges.label = game.i18n.localize("PF1.SpellPoints.Cost");
    else charges.disabled = true; // Non-spellpoint spells do not use charges
  }

  /** @inheritDoc */
  async getChatData(options) {
    const result = await super.getChatData(options);

    const commonProps = result.properties.find((i) => i.id === "common").value;

    if (this.system.sr) {
      commonProps.push({ text: game.i18n.localize("PF1.SpellResistance.Label") });
    }

    // Add charges
    if (this.isCharged && !this.system.atWill) {
      if (this.system.usesSpellPoints) {
        commonProps.push({
          text: `${game.i18n.localize("PF1.SpellPoints.Label")}: ${this.charges}/${this.maxCharges}`,
        });
      } else {
        commonProps.push({ text: `${game.i18n.localize("PF1.Charge.many")}: ${this.charges}/${this.maxCharges}` });
      }
    }

    return result;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#effectiveLevel} instead.
   */
  get spellLevel() {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#spellLevel is deprecated in favor of SpellModel#effectiveLevel",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.effectiveLevel;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#casterLevel} instead.
   */
  get casterLevel() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#casterLevel is deprecated in favor of SpellModel#casterLevel", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.casterLevel;
  }

  /**
   * Linked spellbook
   *
   * @deprecated Use {@link pf1.models.item.SpellModel#spellbook} instead.
   * @type {object|undefined}
   */
  get spellbook() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#spellbook is deprecated in favor of SpellModel#spellbook()", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    const book = this.system.spellbook;
    if (typeof book !== "string") return book;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#getUses} instead.
   * @param {...any} args
   */
  getSpellUses(...args) {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#getSpellUses() is deprecated in favor of SpellModel#getUses()", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.getUses(...args);
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#usesSpellPoints} instead.
   */
  usesSpellPoints() {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#usesSpellPoints is deprecated in favor of SpellModel#usesSpellPoints",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.usesSpellPoints;
  }

  /**
   * Spell components
   *
   * @example
   * Example with Discern Lies on Cleric
   * ```js
   * spell.getSpellComponents(); // => ["V", "S", "M/DF"]
   * ```
   * Same with compacted components
   * ```js
   * spell.getSpellComponents({compact:true}); // => ["V","S", "DF"]
   * ```
   *
   * @deprecated
   * @param {object} options - Additional options
   * @param {boolean} [options.compact] - Remove redundant components (e.g. M/DF becomes DF for divine caster)
   * @returns {string[]} - Component keys
   */
  getSpellComponents(options) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#getSpellComponents() is deprecated in favor of SpellModel#getSpellComponents()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return this.system.getSpellComponents(options);
  }

  /**
   * @deprecated
   * @param {object} itemData - A spell item's data.
   * @returns {[number,number]} - A tuple containing the spell level and caster level in order.
   */
  static getMinimumCasterLevelBySpellData(itemData) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.getMinimumCasterLevelBySpellData() is deprecated in favor of SpellModel.getMinCLFromData()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.getMinCLFromData(itemData);
  }

  /**
   * Get the price of a consumable given the spell level and caster level.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel.getConsumablePrice} instead.
   * @param {...any} args
   */
  static getConsumablePrice(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.getConsumablePrice() is deprecated in favor of SpellModel.getConsumablePrice()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.getConsumablePrice(...args);
  }

  /**
   * Convert spell into a consumable item.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel.toConsumable} instead.
   * @param {...any} args
   */
  static async toConsumable(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.toConsumable() is deprecated in favor of SpellModel.toConsumable()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.toConsumable(...args);
  }

  /**
   * Open Consumable conversion dialog.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel.toConsumablePrompt} instead.
   * @param {...any} args
   */
  static async toConsumablePrompt(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF.toConsumablePrompt() is deprecated in favor of SpellModel.toConsumablePrompt()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    return CONFIG.Item.dataModels.spell.toConsumablePrompt(...args);
  }

  /**
   * Determine if this spell is domain/school spell.
   *
   * @deprecated Use {@link pf1.models.item.SpellModel#domain} instead.
   * @type {boolean}
   */
  get isDomain() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#isDomain is deprecated in favor of SpellModel#domain", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.domain === true;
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
    let bodyContent = "";
    if (body) {
      bodyContent = this.system.description.value;
      if (!bodyContent?.length) {
        const noDesc = "<p class='placeholder'>" + game.i18n.localize("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }
    }

    let headerContent = "";
    if (header) {
      headerContent = renderCachedTemplate("systems/pf1/templates/items/headers/spell-header.hbs", {
        ...data,
        ...(await this.getDescriptionData({ rollData, actionId, isolated })),
        chatcard: chatcard === true,
      });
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
    const result = await super.getDescriptionData(options);

    const system = this.system;
    result.system = system;

    options.rollData ||= result.rollData;

    result.labels = this.getLabels(options);

    // Set information about when the spell is learned
    result.learnedAt = {};
    if (system.learnedAt) {
      const classNames = pf1.utils.packs.classIdMap;
      for (const category of ["class", "domain", "subDomain", "elementalSchool", "bloodline"]) {
        const learnedAt = system.learnedAt[category];
        if (!learnedAt) continue;
        if (!Object.keys(learnedAt).length) continue;
        result.learnedAt[category] = pf1.utils.i18n.join(
          Object.entries(learnedAt).map(([classId, level]) => `${classNames[classId] || classId} ${level}`)
        );
      }
    }

    return result;
  }

  /** @inheritDoc */
  getLabels({ actionId, rollData, isolated } = {}) {
    const labels = super.getLabels({ actionId, rollData, isolated });

    const system = this.system;

    // Spell Level, School, and Components
    labels.level = pf1.config.spellLevels[system.level];
    labels.school = pf1.config.spellSchools[system.school];
    labels.subschool = pf1.utils.i18n.join([...(system.subschool.names ?? [])]);
    labels.components = this.system.getSpellComponents({ compact: true }).join(" ");
    labels.descriptors = pf1.utils.i18n.join([...(system.descriptors.names ?? [])], "conjunction", false);

    labels.sr = (system.sr === true ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No")).toLocaleLowerCase();

    return labels;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#slotCost} instead.
   * @type {number}
   */
  get slotCost() {
    foundry.utils.logCompatibilityWarning("ItemSpellPF#slotCost is deprecated in favor of SpellModel#slotCost", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return this.system.slotCost;
  }

  /**
   * @deprecated Use {@link pf1.models.item.SpellModel#getConcentrationDC} instead.
   * @param {...any} args
   */
  getConcentrationDC(...args) {
    foundry.utils.logCompatibilityWarning(
      "ItemSpellPF#getConcentrationDC() is deprecated in favor of SpellModel#getConcentrationDC()",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );
    this.system.getConcentrationDC(...args);
  }
}
