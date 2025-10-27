import { ItemPhysicalPF } from "./item-physical.mjs";
import { renderCachedTemplate } from "@utils/handlebars/templates.mjs";

/**
 * Equipment item
 *
 * Armor, shields, wondrous items, etc.
 */
export class ItemEquipmentPF extends ItemPhysicalPF {
  /** @inheritDoc */
  static system = Object.freeze({ ...super.system, subtypeName: true });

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

    // Set equipment subtype and slot
    const type = changed.system?.subType;
    if (type !== undefined && type !== this.system.subType) {
      // Set subtype
      const subtype = changed.system?.equipmentSubtype ?? this.system.equipmentSubtype ?? "";
      const subtypes = Object.keys(pf1.config.equipmentTypes[type] ?? {}).filter((o) => !o.startsWith("_"));

      // Current subtype is not valid for current type
      if (!subtypes.includes(subtype)) {
        // Clear if no subtypes exist
        if (subtypes.length === 0) {
          changed.system.equipmentSubtype = "";
        }
        // Set to first subtype if no valid subtype is set
        else if (subtypes.length > 0) {
          changed.system.equipmentSubtype = subtypes[0];
        }
      }

      // Set slot
      const slot = changed.system?.slot ?? this.system.slot ?? "";
      const slotType = type === "other" ? "wondrous" : type; // Fix "other" item default slot type
      const slotTypes = Object.keys(pf1.config.equipmentSlots[slotType] ?? {});
      if (!slot || !slotTypes.includes(slot)) {
        changed.system.slot = slotTypes[0];
      }
    }
  }

  /** @inheritDoc */
  async getDescriptionData(options = {}) {
    const context = await super.getDescriptionData(options);

    const system = this.system;
    const masterwork = system.masterwork ?? false;
    const armor = system.armor ?? {};

    // Change flags from actor or item
    const flags = this.actor?.changeFlags ?? {};
    if (!this.actor) {
      for (const f of this.system.changeFlags) {
        flags[f] = true;
      }
    }

    const isArmor = this.subType === "armor";
    const isShield = this.subType === "shield";

    let speed;

    if (isArmor) {
      /** @type {ActorPF} */
      const actor = this.actor ?? game.user.character;
      speed = actor?.system.attributes?.speed?.land?.unhindered ?? 30;
      if (speed == 0 && !this.actor) speed = 30; // Reset to default

      if (this.system.equipmentSubtype === "mediumArmor" && flags.mediumArmorFullSpeed !== true)
        speed = pf1.documents.actor.ActorPF.getReducedMovementSpeed(speed);
      else if (this.system.equipmentSubtype === "heavyArmor" && flags.heavyArmorFullSpeed !== true)
        speed = pf1.documents.actor.ActorPF.getReducedMovementSpeed(speed);
    }

    const isIdentified = !this.showUnidentifiedData;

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
      const school = this.system.school || this.defaultSchool;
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
  } = {}) {
    const headerContent = header
      ? renderCachedTemplate("systems/pf1/templates/items/headers/equipment-header.hbs", {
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
    const itemData = this.system;

    let eType = this.subType;
    const typeKeys = Object.keys(pf1.config.equipmentTypes);
    if (!typeKeys.includes(eType)) eType = typeKeys[0];

    let eSubtype = this.system.equipmentSubtype;
    const subtypeKeys = Object.keys(pf1.config.equipmentTypes[eType]).filter((o) => !o.startsWith("_"));
    if (!subtypeKeys.includes(eSubtype)) eSubtype = subtypeKeys[0];

    const showIdentified = !this.showUnidentifiedData;

    const isArmor = this.system.isArmor;
    const isOrdinary = isArmor || this.subType === "clothing";

    const subtypeLabels = pf1.config.equipmentTypes[eType];
    labels.subType = subtypeLabels._label;
    if (showIdentified || isOrdinary) {
      labels.childType = subtypeLabels[eSubtype];
    } else {
      // Obfuscate wondrous as other
      if (this.subType === "wondrous") labels.subType = pf1.config.equipmentTypes.other._label;
    }

    if (isArmor && labels.childType) {
      labels.childTypeDistinct = true;
    }

    let ac = itemData.armor.value || 0;
    if (showIdentified) ac += itemData.armor?.enh || 0;

    if (ac > 0) {
      labels.armor = `${ac} ${game.i18n.localize("PF1.ACNormal")}`;
      labels.armorValue = ac;
      if (labels.broken) {
        labels.armorValueEffective = Math.floor(ac / 2);
      }
    }

    const acp = itemData.armor?.acp || 0;
    if (acp > 0) {
      labels.acp = true;
      labels.acpEffective = Math.max(0, acp + (itemData.masterwork ? -1 : 0));
    }
    const mdex = itemData.armor?.dex ?? null;
    if (Number.isFinite(mdex)) labels.mdex = true;

    if (this.hasSlots || this.system.isArmor) {
      if (this.subType === "armor") {
        labels.slot = pf1.config.equipmentSlots.armor.armor;
      } else if (this.subType === "shield") {
        labels.slot = pf1.config.equipmentSlots.shield.shield;
      } else {
        labels.slot = pf1.config.equipmentSlots.wondrous[itemData.slot];
      }
    }

    return labels;
  }

  /** @inheritDoc */
  get canEquip() {
    // Always true if not in container
    if (!this.inContainer) return true;

    switch (this.subType) {
      case "armor":
      case "shield":
      case "clothing":
        return false;
      case "wondrous":
      case "other":
        return this.system.slot === "slotless";
    }
    return true;
  }

  prepareBaseData() {
    super.prepareBaseData();

    this.system.isArmor = ["armor", "shield"].includes(this.subType);
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();
    const itemData = this.system;

    // Add enhancement bonus
    itemData.armor.enh ??= 0;

    const enh = itemData.armor.enh || 0;
    itemData.armor.total = (itemData.armor.value || 0) + enh;

    // Feed info back to actor
    if (itemData.equipped !== false) {
      this.applyEquippedEffects();
    }
  }

  /**
   * Apply effects of equipping this item.
   */
  applyEquippedEffects() {
    const itemData = this.system;

    if (!this.isActive) return;

    const actor = this.actor;
    // Guard against weirdness with unlinked data (data is undefined at this state), and also basic test for if this item has actor.
    if (!actor?.system || !actor?.equipment) return;

    switch (this.subType) {
      case "shield": {
        const shieldTypes = pf1.config.shieldTypes;
        const subtype = itemData.equipmentSubtype;
        let shieldType = actor.equipment.shield.type;
        if (subtype === "other" && shieldType < shieldTypes.other) shieldType = shieldTypes.other;
        else if (subtype === "lightShield" && shieldType < shieldTypes.light) shieldType = shieldTypes.light;
        else if (subtype === "heavyShield" && shieldType < shieldTypes.heavy) shieldType = shieldTypes.heavy;
        else if (subtype === "towerShield" && shieldType < shieldTypes.tower) shieldType = shieldTypes.tower;
        if (actor.equipment.shield.type !== shieldType) {
          actor.equipment.shield.type = shieldType;
          actor.equipment.shield.id = this.id;
        }
        break;
      }
      case "armor": {
        const armorTypes = pf1.config.armorTypes;
        const subtype = itemData.equipmentSubtype;
        let armorType = actor.equipment.armor.type;
        if (subtype === "lightArmor" && armorType < armorTypes.light) armorType = armorTypes.light;
        else if (subtype === "mediumArmor" && armorType < armorTypes.medium) armorType = armorTypes.medium;
        else if (subtype === "heavyArmor" && armorType < armorTypes.heavy) armorType = armorTypes.heavy;
        if (armorType !== actor.equipment.armor.type) {
          actor.equipment.armor.type = armorType;
          actor.equipment.armor.id = this.id;
        }
        break;
      }
    }
  }

  /**
   * Does the equipment subtype use slots.
   *
   * @type {boolean}
   */
  get hasSlots() {
    return pf1.config.slottedEquipmentTypes.has(this.subType);
  }

  /**
   * @inheritDoc
   *
   * @remarks Supports both weapon and armor proficiencies.
   */
  getProficiency(weapon = true) {
    if (weapon) return this.isProficient;

    const subType = this.subType;
    if (!this.system.isArmor) throw new Error(`"${subType}" does not support proficiency`);

    const actor = this.actor;
    if (!actor) return true; // No actor, so always proficient

    return actor.hasArmorProficiency(this);
  }

  /**
   * Retrieve armor proficiency type required by this item.
   *
   * @remarks
   * - Null if no relevant proficiency found. Possibly an error.
   *
   * @type {keyof typeof pf1.config.armorProficiencies | null}
   * @throws - If used on item that is not an armor or a shield.
   * @since PF1 v10
   */
  get baseArmorProficiency() {
    const subType = this.subType;
    if (!this.system.isArmor) throw new Error(`"${subType}" does not support proficiency`);

    // Item type to proficiency maps
    const proficiencyMaps = {
      armor: {
        lightArmor: "lgt",
        mediumArmor: "med",
        heavyArmor: "hvy",
      },
      shield: {
        other: "shl", // buckler
        lightShield: "shl",
        heavyShield: "shl",
        towerShield: "twr",
      },
    };

    return proficiencyMaps[subType][this.system.equipmentSubtype] ?? null;
  }

  /**
   * @see {@link https://aonprd.com/Rules.aspx?Name=Armor%20for%20Unusual%20Creatures&Category=Armor}
   *
   * @inheritdoc
   * @remarks - Only armor and shields get anything besides 1.
   * @since PF1 v10
   */
  getWeightMultiplier() {
    if (!this.system.isArmor) return 1;

    return this._getArmorWeightMultiplier();
  }

  /**
   * @see {@link https://aonprd.com/Rules.aspx?Name=Armor%20for%20Unusual%20Creatures&Category=Armor}
   *
   * @inheritdoc
   * @remarks - Only armor and shields get anything besides 1.
   * @since PF1 vNEXT
   */
  getCostMultiplier() {
    if (!this.system.isArmor) return 1;

    return this._getArmorCostMultiplier();
  }

  /**
   * @inheritDoc
   */
  get isProficient() {
    if (this.system.proficient) return true;
    return this.actor?.hasWeaponProficiency?.(this) ?? true;
  }

  /**
   * @inheritDoc
   */
  get effectiveCl() {
    if (!this.system.isArmor) return super.effectiveCl;

    return this.system.cl ?? (this.system.armor?.enh || 0) * 3;
  }

  /**
   * @inheritDoc
   */
  get defaultSchool() {
    if (this.system.isArmor) return "abj";
    return "trs";
  }
}
