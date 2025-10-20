import { ItemPhysicalPF } from "./item-physical.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Weapon item
 */
export class ItemWeaponPF extends ItemPhysicalPF {
  /**
   * @internal
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    // Set weapon subtype if not present
    const newWeaponType = changed.system?.subType;
    if (newWeaponType != null && newWeaponType !== this.system.subType) {
      const subtype = changed.system.weaponSubtype ?? this.system.weaponSubtype ?? "";
      const keys = Object.keys(pf1.config.weaponTypes[newWeaponType]).filter((o) => !o.startsWith("_"));
      if (!subtype || !keys.includes(subtype)) {
        changed.system.weaponSubtype = keys[0];
      }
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
  } = {}) {
    const headerContent = header
      ? renderCachedTemplate("systems/pf1/templates/items/headers/attack-header.hbs", {
          ...data,
          ...(await this.getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    let bodyContent = "";
    if (body) bodyContent = this.system.description.value;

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
    if (this.system.weaponGroups?.base?.length) {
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

    if (this.showUnidentifiedData) {
      if (result.labels.weaponSubtype) {
        const commonProps = result.properties.find((i) => i.id === "common").value;
        commonProps.push({ text: result.labels.weaponSubtype });
      }
    }

    return result;
  }

  /** @inheritDoc */
  getProficiency(weapon = true) {
    if (!weapon) throw new Error("Weapons do not support non-weapon proficiency");

    return this.isProficient;
  }

  /** @inheritDoc */
  get isProficient() {
    if (this.system.proficient) return true;
    return this.actor?.hasWeaponProficiency?.(this) ?? true;
  }

  /**
   * @inheritDoc
   * @remarks
   * Not 100% RAW correct as this applies armor table to weapons,
   * but since Paizo did not provide a table for weapons
   * besides stating weapons for small are half weight, we assume they use the same table.
   * @todo
   * - Strict rules where we don't infer.
   *
   * @see {@link pf1.documents.item.ItemEquipmentPF.getWeightMultiplier}
   */
  getWeightMultiplier() {
    // Use same as armor, even though Paizo has only stats for halving for small and nothing else.
    return this._getArmorWeightMultiplier();
  }

  /**
   * @inheritDoc
   * @remarks
   * - Same issues as with {@link getWeightMultiplier weight multiplier}.
   * @todo
   * - Strict rules where we don't infer.
   *
   * @see {@link pf1.documents.item.ItemEquipmentPF.getWeightMultiplier}
   */
  getCostMultiplier() {
    // Same deal as with weight, Paizo never gave rules for this
    return this._getArmorCostMultiplier();
  }

  /**
   * @inheritDoc
   */
  get effectiveCl() {
    return this.system.cl ?? (this.system.enh || 0) * 3;
  }

  /**
   * @inheritDoc
   */
  get defaultSchool() {
    return "evo";
  }
}
