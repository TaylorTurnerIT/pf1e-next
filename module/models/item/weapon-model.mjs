import * as PF1CONST from "../../const.mjs";
import { PhysicalItemModel } from "./abstract/physical-item-model.mjs";

/**
 * Weapon item data model
 *
 * @hideconstructor
 */
export class WeaponModel extends PhysicalItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "weapon",
    label: "CONFIG.Item.typeLabels.weapon",
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "misc" }),
      weaponSubtype: new fields.StringField(),
      proficient: new fields.BooleanField({ ...optional }), // Forced proficiency
      masterwork: new fields.BooleanField({ ...optional }),
      nonhumanoid: new fields.BooleanField({ ...optional }),
      enh: new fields.NumberField({ integer: true, min: 0, nullable: true, ...optional }),
      held: new fields.StringField({ ...optional }),
      hands: new fields.NumberField({ integer: true, min: 0, ...optional }),
      baseTypes: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      weaponGroups: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      properties: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      ...pf1.models.item.factory.material(),
      ...pf1.models.item.factory.ammo(),
      ...pf1.models.item.factory.resource(),
      mods: new fields.TypedObjectField(
        new fields.TypedSchemaField({
          basic: pf1.models.item.modifications.BasicModification,
          magic: pf1.models.item.modifications.MagicQuality,
          weapon: pf1.models.item.modifications.WeaponModification,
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

    // Set weapon subtype if not present
    const newWeaponType = changed.system?.subType;
    if (newWeaponType != null && newWeaponType !== this.subType) {
      const subtype = changed.system.weaponSubtype ?? this.weaponSubtype ?? "";
      const keys = Object.keys(pf1.config.weaponTypes[newWeaponType]).filter((o) => !o.startsWith("_"));
      if (!subtype || !keys.includes(subtype)) {
        changed.system.weaponSubtype = keys[0];
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    source = super.migrateData(source, ...args);

    if (source.properties && !Array.isArray(source.properties)) {
      source.properties = Object.entries(source.properties)
        .filter(([_, enabled]) => enabled)
        .map(([key]) => key);
    }

    return source;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.proficient === false) delete source.proficient;
    if (source.nonhumanoid === false) delete source.nonhumanoid;

    if (source.showInQuickbar === false) delete source.showInQuickbar;
    if (source.showInCombat === false) delete source.showInCombat;

    if (!source.enh) delete source.enh;

    if (!source.held) delete source.held;
    else if (source.held === "1h") delete source.held;

    if (source.hands === 1) delete source.hands;

    if (!source.baseTypes?.length) delete source.baseTypes;
    if (!source.weaponGroups?.length) delete source.weaponGroups;

    if (source.properties?.length === 0) {
      delete source.properties;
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

    this.weaponSubtype ??= "light";

    this.hands ??= 1;
    this.held ??= "1h";
    this.enh ??= null;

    this.proficient ??= false;
    this.masterwork ??= false;
    this.nonhumanoid ??= false;

    // Ensure masterwork state is correct
    if (this.masterwork === false) {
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

    this.properties ??= new Set();
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getEnhancementCost(bonus, additive = false) {
    if (additive) {
      bonus += this.enh;
      bonus += this._getComponentEnhancementMod();
    }

    const enhCosts = pf1.config.itemEnhancement.cost.weapon;
    const enhTyped = enhCosts[this.subType] ?? enhCosts.default;
    const enhCost = enhTyped[bonus - 1] ?? 0;

    return enhCost * pf1.config.currency.standardRate;
  }

  /** @inheritDoc */
  getEnhancement() {
    const enh = this.enh ?? 0;

    const mod = this._getComponentEnhancementMod();

    return {
      bonus: enh,
      virtual: mod,
      total: enh + mod,
    };
  }

  /**
   * @inheritDoc
   * @see {@link pf1.models.item.EquipmentModel#getWeightMultiplier}
   * @todo
   * - Strict rules where we don't infer.
   *
   * @remarks
   * Not 100% RAW correct as this applies armor table to weapons,
   * but since Paizo did not provide a table for weapons
   * besides stating weapons for small are half weight, we assume they use the same table.
   */
  getWeightMultiplier() {
    // Siege weapons follow their own rules
    if (this.subType === "siege") return 1;

    // Use same as armor, even though Paizo has only stats for halving for small and nothing else.
    if (game.settings.get(PF1CONST.SYSTEM_ID, "armorMultiplierToWeapons")) {
      return this._getArmorWeightMultiplier();
    }

    const actorSizeValue = this.parent?.actor?.system.traits?.size?.value;
    const actorSize = pf1.utils.Size.getKey(actorSizeValue);
    const itemSize = this.size;
    const size = this.resizing ? actorSize || itemSize : itemSize;
    const mult = pf1.config.weaponWeight[size];

    return mult ?? 1;
  }

  /**
   * @inheritDoc
   * @see {@link pf1.models.item.EquipmentModel#getWeightMultiplier}
   * @todo
   * - Strict rules where we don't infer.
   *
   * @remarks
   * - Same issues as with {@link getWeightMultiplier weight multiplier}.
   */
  getSizeCostMultiplier() {
    // Siege weapons follow their own rules
    if (this.subType === "siege") return 1;

    // Same deal as with weight, Paizo never gave rules for this
    if (game.settings.get(PF1CONST.SYSTEM_ID, "armorMultiplierToWeapons")) {
      return this._getArmorCostMultiplier();
    }

    const actorSizeValue = this.parent?.actor?.system.traits?.size?.value;
    const actorSize = pf1.utils.Size.getKey(actorSizeValue);
    const itemSize = this.size;
    const size = this.resizing ? actorSize || itemSize : itemSize;
    const mult = pf1.config.weaponCost[size];

    return mult ?? 1;
  }

  /** @inheritDoc */
  _sizeAdjustedHealth() {
    // Siege weapons follow their own rules
    if (this.subType === "siege") return this.hp.base;
    return super._sizeAdjustedHealth();
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
  getProficiency(weapon = true) {
    if (!weapon) throw new Error("Weapons do not support non-weapon proficiency");

    return this.isProficient;
  }

  // SYSTEM GETTER OVERRIDES

  /** @inheritDoc */
  get isProficient() {
    if (this.proficient) return true;
    return this.parent.actor?.hasWeaponProficiency?.(this.parent) ?? true;
  }

  /** @inheritDoc */
  get defaultSchool() {
    return "evo";
  }

  /** @inheritDoc */
  get effectiveCL() {
    return this.cl ?? (this.enh || 0) * 3;
  }

  /** @inheritDoc */
  get capabilities() {
    const finesse = this.properties.has("fin") || this.weaponSubtype === "light";

    return {
      ...super.capabilities,
      finesse,
    };
  }

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);

    result.item.properties = {};
    for (const key of this.properties) result.item.properties[key] = true;

    return result;
  }

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    const { weaponTypes } = pf1.config;

    // Type and subtype labels
    let wType = this.subType;
    const typeKeys = Object.keys(weaponTypes);
    if (!typeKeys.includes(wType)) wType = typeKeys[0];

    const wTypeInfo = weaponTypes[wType];

    let wSubtype = this.weaponSubtype;
    const subtypeKeys = Object.keys(wTypeInfo).filter((o) => !o.startsWith("_"));
    if (!subtypeKeys.includes(wSubtype)) wSubtype = subtypeKeys[0];

    labels.subType = wTypeInfo._label;
    labels.childType = wTypeInfo[wSubtype];

    labels.properties = [...this.properties].map((id) => pf1.config.weaponProperties[id] || id);

    // Add weapon groups
    if (this.weaponGroups?.base?.size) {
      const groups = this.weaponGroups.names;
      labels.weaponGroups = pf1.utils.i18n.join(groups);
    }

    // Add weapon properties as specials
    if (this.properties?.size) {
      const specials = [...this.properties].map((key) => pf1.config.weaponProperties[key] || key);

      labels.weaponSpecials = pf1.utils.i18n.join(specials);
    }

    // Add siege flag and size
    labels.isSiege = this.subType === "siege";
    labels.size = pf1.config.actorSizes[this.size];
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
      ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1-next/templates/items/description/attack-header.hbs", {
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
  async getChatData(options) {
    const result = await super.getChatData(options);

    if (this.showIdentified !== false) {
      if (result.labels.weaponSubtype) {
        const commonProps = result.properties.find((i) => i.id === "common").value;
        commonProps.push({ text: result.labels.weaponSubtype });
      }
    }

    return result;
  }
}
