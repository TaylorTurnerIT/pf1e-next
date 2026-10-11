import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * Equipment item data model
 *
 * Armor, shields, wondrous items, etc.
 *
 * @hideconstructor
 */
export class EquipmentModel extends PhysicalItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "equipment",
    label: "CONFIG.Item.typeLabels.equipment",
    passive: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "armor" }),
      slot: new fields.StringField({ initial: "slotless" }),
      equipmentSubtype: new fields.StringField(), // Armor & shield type
      masterwork: new fields.BooleanField({ ...optional }),
      nonhumanoid: new fields.BooleanField({ ...optional }),
      proficient: new fields.BooleanField({ ...optional }), // Forced proficiency
      nonlethal: new fields.BooleanField({ ...optional }),
      hands: new fields.NumberField({ integer: true, min: 0, ...optional }),
      baseTypes: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      armor: new fields.SchemaField(
        {
          value: new fields.NumberField({ integer: true, min: 0, ...optional }),
          dex: new fields.NumberField({ integer: true, nullable: true, ...optional }),
          acp: new fields.NumberField({ integer: true, min: 0, ...optional }),
          enh: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
          ...pf1.models.item.factory.material(),
        },
        { ...optional },
      ),
      spellFailure: new fields.NumberField({ integer: true, min: 0, max: 100, ...optional }),
      ...pf1.models.item.factory.ammo(),
      ...pf1.models.item.factory.resource(),
      mods: new fields.TypedObjectField(
        new fields.TypedSchemaField({
          basic: pf1.models.item.modifications.BasicModification,
          magic: pf1.models.item.modifications.MagicQuality,
          armor: pf1.models.item.modifications.ArmorModification,
        }),
      ),
    };

    return schema;
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

    // Set equipment subtype and slot
    const type = changed.system?.subType;
    if (type?.length && type !== this.subType) {
      // Set subtype
      const subtype = changed.system?.equipmentSubtype ?? this.equipmentSubtype ?? "";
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
      const slot = changed.system?.slot ?? this.slot ?? "";
      const slotType = type === "other" ? "wondrous" : type; // Fix "other" item default slot type
      const slotTypes = Object.keys(pf1.config.equipmentSlots[slotType] ?? {});
      if (!slot || !slotTypes.includes(slot)) {
        changed.system.slot = slotTypes[0];
      }
    }
  }

  /** @inheritDoc */
  static defaultName({ subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.equipment.${subType}.one`;
    return null;
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    source = super.migrateData(source, ...args);

    if (source.armor) {
      const oldType = source.armor.type;
      if (oldType && !source.subType) {
        switch (oldType) {
          case "clothing":
            source.subType = "clothing";
            delete source.equipmentSubtype;
            break;
          case "shield":
            source.subType = "shield";
            source.equipmentSubtype ??= "lightShield";
            break;
          case "misc":
            source.subType = "wondrous";
            source.slot ??= "slotless";
            delete source.equipmentSubtype;
            break;
          case "light":
          case "medium":
          case "heavy":
            source.subType = "armor";
            source.equipmentSubtype ??= `${oldType}Armor`;
            break;
        }
      }

      // Convert nested categories into primary categories
      if (source.subType === "misc") {
        switch (source.equipmentSubtype) {
          case "other":
          case "clothing":
          case "wondrous":
            source.subType = source.equipmentSubtype;
            delete source.equipmentSubtype;
            break;
        }
      }

      // Fix negative ACP. Was never supported but was allowed.
      // @since v11.4
      if (source.armor.acp < 0) {
        source.armor.acp = Math.floor(Math.abs(source.armor.acp));
      }
    }

    return source;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.showInQuickbar === false) delete source.showInQuickbar;

    if (source.masterwork === false) delete source.masterwork;
    if (source.proficient === false) delete source.proficient;
    if (source.nonhumanoid === false) delete source.nonhumanoid;
    if (source.nonlethal === false) delete source.nonlethal;

    if (!source.spellFailure) delete source.spellFailure;

    if (source.armor) {
      if (!source.armor.value) delete source.armor.value;
      if (source.armor.dex === null) delete source.armor.dex;
      if (!source.armor.acp) delete source.armor.acp;
      if (!source.armor.enh) delete source.armor.enh;

      // Material
      if (source.armor.material) {
        if (source.armor.material.base) {
          if (source.armor.material.base.custom !== true) delete source.armor.material.base.custom;
          if (!source.armor.material.base.value) delete source.armor.material.base.value;
        }
        if (foundry.utils.isEmpty(source.armor.material.base)) delete source.armor.material.base;

        if (source.armor.material.normal) {
          if (source.armor.material.normal.custom !== true) delete source.armor.material.normal.custom;
          if (!source.armor.material.normal.value) delete source.armor.material.normal.value;
        }
        if (foundry.utils.isEmpty(source.armor.material.normal)) delete source.armor.material.normal;
        if (foundry.utils.isEmpty(source.armor.material)) delete source.armor.material;
      }

      if (foundry.utils.isEmpty(source.armor)) delete source.armor;
    }

    if (source.uses) {
      if (source.uses.per) {
        // Nothing
      }
      else if (source.uses.source) {
        // Nothing
      }
      else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.isArmor = ["armor", "shield"].includes(this.subType);

    if (this.equipped && this.parent.inContainer) {
      // Only slotless wondrous magic items are active in containers
      if (this.subtype !== "wondrous" && this.slot !== "slotless") {
        this.equipped = false;
      }
    }

    this.slot ??= "slotless";
    this.subType ??= "armor";
    this.equipmentSubtype ??= "lightArmor";

    this.masterwork ??= false;
    this.spellFailure ??= 0;
    this.nonhumanoid ??= false;

    this.baseTypes ??= new Set();

    this.armor ??= {};
    // Add enhancement bonus
    this.armor.enh ??= null;
    this.armor.value ??= 0;
    this.armor.total = this.armor.value + this.armor.enh;
    this.armor.acp ||= 0;
    this.armor.acpBase = this.armor.acp;

    this.armor.material ??= {};
    this.armor.material.base ??= {};
    this.armor.material.normal ??= {};
    this.armor.material.normal.custom ??= false;
    this.armor.material.addon ??= new Set();

    // Ensure masterwork state is correct
    if (this.masterwork === false && this.isArmor) {
      if (this.getEnhancement().bonus > 0) this.masterwork = true;
      else {
        const material = pf1.registry.materials.get(this.normalMaterial);
        if (material?.masterwork) this.masterwork = true;
        else {
          const addonMwk = this.addonMaterial.some((m) => pf1.registry.materials.get(m)?.masterwork);
          if (addonMwk) this.masterwork = true;
        }
      }
    }

    // Masterwork reduces ACP by 1
    if (this.masterwork && this.isArmor) {
      this.armor.acp -= 1;
    }

    // Modifications
    if (this.mods) {
      for (const mod of Object.values(this.mods)) {
        if (mod.ac) this.armor.value += mod.ac;
        if (mod.acp) this.armor.acp += mod.acp;
        if (mod.maxDex && this.armor.dex !== null) this.armor.dex += mod.maxDex;
      }
    }

    // Constrain values
    if (this.armor.value < 0) this.armor.value = 0;
    if (this.armor.acp < 0) this.armor.acp = 0;
    if (this.armor.dex < 0) this.armor.dex = 0;
  }

  prepareDerivedData() {
    super.prepareDerivedData();

    // Feed info back to actor
    if (this.equipped) {
      this.applyEquippedEffects();
    }
  }

  /**
   * Apply effects of equipping this item.
   */
  applyEquippedEffects() {
    if (!this.isActive) return;

    const actor = this.parent.actor;
    // Guard against weirdness with unlinked data (data is undefined at this state), and also basic test for if this item has actor.
    if (!actor?.system || !actor?.equipment) return;

    switch (this.subType) {
      case "shield": {
        const shieldTypes = pf1.config.shieldTypes;
        const subtype = this.equipmentSubtype;
        let shieldType = actor.equipment.shield.type;
        if (subtype === "other" && shieldType < shieldTypes.other) shieldType = shieldTypes.other;
        else if (subtype === "lightShield" && shieldType < shieldTypes.light) shieldType = shieldTypes.light;
        else if (subtype === "heavyShield" && shieldType < shieldTypes.heavy) shieldType = shieldTypes.heavy;
        else if (subtype === "towerShield" && shieldType < shieldTypes.tower) shieldType = shieldTypes.tower;
        if (shieldType >= actor.equipment.shield.type) {
          actor.equipment.shield.type = shieldType;
          actor.equipment.shield.id = this.parent.id;
        }
        break;
      }
      case "armor": {
        const armorTypes = pf1.config.armorTypes;
        const subtype = this.equipmentSubtype;
        let armorType = actor.equipment.armor.type;
        if (subtype === "lightArmor" && armorType < armorTypes.light) armorType = armorTypes.light;
        else if (subtype === "mediumArmor" && armorType < armorTypes.medium) armorType = armorTypes.medium;
        else if (subtype === "heavyArmor" && armorType < armorTypes.heavy) armorType = armorTypes.heavy;
        if (armorType >= actor.equipment.armor.type) {
          actor.equipment.armor.type = armorType;
          actor.equipment.armor.id = this.parent.id;
        }
        break;
      }
    }
  }

  // MODEL SPECIFIC FUNCTIONS

  /**
   * @inheritDoc
   *
   * @remarks Supports both weapon and armor proficiencies.
   */
  getProficiency(weapon = true) {
    if (weapon) return this.isProficient;

    const subType = this.subType;
    if (!this.isArmor) throw new Error(`"${subType}" does not support proficiency`);

    const actor = this.parent.actor;
    if (!actor) return true; // No actor, so always proficient

    return actor.hasArmorProficiency(this);
  }

  /**
   * Item type to proficiency maps
   */
  static PROFICIENCY = /** @type {const} */ ({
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
  });

  /**
   * Retrieve armor proficiency type required by this item.
   *
   * @remarks
   * - Null if no relevant proficiency found. Possibly an error.
   *
   * @throws {Error} - If used on item that is not an armor or a shield.
   * @type {keyof typeof pf1.config.armorProficiencies | null}
   * @since PF1 v10
   */
  get baseArmorProficiency() {
    const subType = this.subType;
    if (!this.isArmor) throw new Error(`"${subType}" does not support proficiency`);

    return this.constructor.PROFICIENCY[subType][this.equipmentSubtype] ?? null;
  }

  // MODEL SPECIFIC GETTERS

  /** @inheritDoc */
  get canEquip() {
    if (this.parent.actor?.system.constructor.metadata?.container === true) return false;

    // Always true if not in container
    if (!this.parent.inContainer) return true;

    switch (this.subType) {
      case "armor":
      case "shield":
      case "clothing":
        return false;
      case "wondrous":
      case "other":
        return this.slot === "slotless";
    }
    return true;
  }

  /**
   * Does the equipment subtype use slots.
   *
   * @type {boolean}
   */
  get hasSlots() {
    return pf1.config.slottedEquipmentTypes.has(this.subType);
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getEnhancementCost(bonus, additive = false) {
    if (!this.isArmor) return 0;

    if (additive) bonus += this.enh;
    const enhCosts = pf1.config.itemEnhancement.cost.equipment;
    const enhTyped = enhCosts[this.subType] ?? enhCosts.default;

    const cost = enhTyped[bonus - 1] ?? 0;

    return cost * pf1.config.currency.standardRate;
  }

  /** @inheritDoc */
  getEnhancement() {
    const enh = this.isArmor ? (this.armor.enh ?? 0) : 0;

    const mod = this._getComponentEnhancementMod();

    return {
      bonus: enh,
      virtual: mod,
      total: enh + mod,
    };
  }

  /** @inheritDoc */
  get isProficient() {
    if (this.proficient) return true;
    return this.parent.actor?.hasWeaponProficiency?.(this.parent) ?? true;
  }

  /**
   * @see {@link https://aonprd.com/Rules.aspx?Name=Armor%20for%20Unusual%20Creatures&Category=Armor}
   *
   * @remarks - Only armor and shields get anything besides 1.
   * @since PF1 v10
   * @inheritdoc
   */
  getWeightMultiplier() {
    if (!this.isArmor) return 1;

    return this._getArmorWeightMultiplier();
  }

  /**
   * @see {@link https://aonprd.com/Rules.aspx?Name=Armor%20for%20Unusual%20Creatures&Category=Armor}
   *
   * @remarks - Only armor and shields get anything besides 1.
   * @since PF1 vNEXT
   * @inheritdoc
   */
  getSizeCostMultiplier() {
    if (!this.isArmor) return 1;

    return this._getArmorCostMultiplier();
  }

  // SYSTEM GETTER OVERRIDES

  /** @inheritDoc */
  get baseMaterial() {
    return this.armor.material.base.value || super.baseMaterial;
  }

  /** @inheritDoc */
  get normalMaterial() {
    return this.armor.material.normal.value || super.normalMaterial;
  }

  /** @inheritDoc */
  get addonMaterial() {
    return this.armor.material.addon || super.addonMaterial;
  }

  /** @inheritDoc */
  get defaultSchool() {
    if (this.isArmor) return "abj";
    return "trs";
  }

  /** @inheritDoc */
  get effectiveCL() {
    if (this.isArmor) return this.cl ?? (this.armor.enh || 0) * 3;
    return super.effectiveCL;
  }

  /** @inheritDoc */
  get isActive() {
    if (this.quantity === 0) return false;
    if (this.hp.value <= 0) return false; // Destroyed
    return this.equipped === true;
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    let eType = this.subType;
    const typeKeys = Object.keys(pf1.config.equipmentTypes);
    if (!typeKeys.includes(eType)) eType = typeKeys[0];

    let eSubtype = this.equipmentSubtype;
    const subtypeKeys = Object.keys(pf1.config.equipmentTypes[eType]).filter((o) => !o.startsWith("_"));
    if (!subtypeKeys.includes(eSubtype)) eSubtype = subtypeKeys[0];

    const showIdentified = this.showIdentified !== false;

    const isArmor = this.isArmor;
    const isOrdinary = isArmor || this.subType === "clothing";

    const subtypeLabels = pf1.config.equipmentTypes[eType];
    labels.subType = subtypeLabels._label;
    if (showIdentified || isOrdinary) {
      labels.childType = subtypeLabels[eSubtype];
    }
    else {
      // Obfuscate wondrous as other
      if (this.subType === "wondrous") labels.subType = pf1.config.equipmentTypes.other._label;
    }

    if (isArmor && labels.childType) {
      labels.childTypeDistinct = true;
    }

    let ac = this.armor.value || 0;
    if (showIdentified) ac += this.armor?.enh || 0;

    if (ac > 0) {
      labels.armor = `${ac} ${_loc("PF1.AC.Abbr")}`;
      labels.armorValue = ac;
      if (labels.broken) {
        labels.armorValueEffective = Math.floor(ac / 2);
      }
    }

    const mdex = this.armor?.dex ?? null;
    if (Number.isFinite(mdex)) labels.mdex = true;

    if (this.hasSlots || this.isArmor) {
      if (this.subType === "armor") {
        labels.slot = pf1.config.equipmentSlots.armor.armor;
      }
      else if (this.subType === "shield") {
        labels.slot = pf1.config.equipmentSlots.shield.shield;
      }
      else {
        labels.slot = pf1.config.equipmentSlots.wondrous[this.slot];
      }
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
    identified = false,
    placeholder = true,
    container = true,
  } = {}) {
    const headerContent = header
      ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1/templates/items/description/equipment-header.hbs", {
          ...data,
          ...(await this._getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    let bodyContent = "";
    if (body) {
      bodyContent = identified ? this.description.value : this.description.unidentified;
      if (!bodyContent?.length && placeholder) {
        const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }

      if (container) {
        const elem = document.createElement("section");
        elem.classList.add("description-body");
        elem.innerHTML = bodyContent;

        if (header) {
          const separator = `<h3 class="description-header">${_loc("PF1.Description")}</h3>`;
          elem.insertAdjacentHTML("afterbegin", separator);
        }

        bodyContent = elem.outerHTML;
      }
    }

    return headerContent + bodyContent;
  }

  /** @inheritDoc */
  async _getDescriptionData(options = {}) {
    const context = await super._getDescriptionData(options);

    const masterwork = this.masterwork;
    const armor = this.armor;

    let actor = this.parent.actor;

    // Change flags from actor or item
    const flags = actor?.changeFlags ?? new Set();
    if (!actor) {
      for (const f of this.changeFlags) {
        flags.add(f);
      }
    }

    const isArmor = this.subType === "armor";
    const isShield = this.subType === "shield";

    let speed;

    if (isArmor) {
      actor ??= game.user.character;
      speed = actor?.system.attributes?.speed?.land?.unhindered ?? 30;
      if (speed === 0 && !this.actor) speed = 30; // Reset to default

      if (this.equipmentSubtype === "mediumArmor" && flags.mediumArmorFullSpeed !== true)
        speed = pf1.documents.ActorPF.getReducedMovementSpeed(speed);
      else if (this.equipmentSubtype === "heavyArmor" && flags.heavyArmorFullSpeed !== true)
        speed = pf1.documents.ActorPF.getReducedMovementSpeed(speed);
    }

    const isIdentified = this.showIdentified !== false;

    let acBonus = armor.value ?? 0;
    if (isIdentified) acBonus += armor.enh ?? 0;

    context.armor = {
      bonus: acBonus,
      maxDex: armor.dex,
      maxDexActive: Number.isNumeric(armor.dex),
      acp: -Math.max(0, (armor.acp ?? 0) + (masterwork ? -1 : 0)),
      speed: pf1.utils.convertDistance(speed)[0],
    };

    context.asf = this.spellFailure ?? 0;

    context.isArmor = isArmor;
    context.isShield = isShield;
    context.isArmorLike = isArmor || isShield;
    context.unit = pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;

    // Clear armor data if nothing was added
    if (!context.armor.bonus && !context.armor.maxDexActive && !context.armor.acp && !context.isArmorLike) {
      delete context.armor;
    }

    if (isIdentified && this.cl > 0) {
      const school = this.school || this.defaultSchool;
      const strength = this.auraStrength;
      context.aura = {
        cl: this.cl,
        school: pf1.config.spellSchools[school] || school,
        strength,
        label: pf1.config.auraStrengths[strength],
      };
    }

    return context;
  }
}
