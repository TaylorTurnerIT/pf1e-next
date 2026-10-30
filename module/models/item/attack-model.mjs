import { ActionItemModel } from "./abstract/action-item-model.mjs";

/**
 * Attack item data model
 *
 * Non-specific combat related actions. Mainly used to populate the combat tab.
 *
 * @hideconstructor
 */
export class AttackModel extends ActionItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "attack",
    label: "CONFIG.Item.typeLabels.attack",
    classAssociation: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema({ subType: "misc", changes: false }),
      weapon: new fields.SchemaField(
        {
          category: new fields.StringField({ ...optional }),
          type: new fields.StringField({ ...optional }),
        },
        { ...optional },
      ),
      proficient: new fields.BooleanField({ ...optional }), // Forced proficiency
      masterwork: new fields.BooleanField({ ...optional }),
      enh: new fields.NumberField({ integer: true, nullable: true, min: 0, ...optional }),
      held: new fields.StringField({ ...optional }),
      broken: new fields.BooleanField({ ...optional }),
      technology: new fields.BooleanField({ ...optional }),
      baseTypes: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      weaponGroups: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      properties: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
      class: new fields.StringField({ ...optional }), // Associated class
      ...pf1.models.item.factory.material(),
      ...pf1.models.item.factory.ammo(),
      ...pf1.models.item.factory.resource(),
      mods: new fields.TypedObjectField(
        new fields.TypedSchemaField({
          magic: pf1.models.item.modifications.MagicQuality,
          weapon: pf1.models.item.modifications.WeaponModification,
        }),
      ),
    };

    delete schema.tag; // No tag for attacks

    delete schema.showInCombat; // Attacks always show in combat tab

    return schema;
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
    if (source.broken === false) delete source.broken;
    if (source.masterwork === false) delete source.masterwork;
    if (!source.enh) delete source.enh;
    if (source.held === "1h") delete source.held;
    if (source.technology === false) delete source.technology;

    if (source.weapon) {
      if (!source.weapon.category) delete source.weapon.category;
      if (!source.weapon.type) delete source.weapon.type;
    }
    if (foundry.utils.isEmpty(source.weapon)) delete source.weapon;

    if (!source.baseTypes?.length) delete source.baseTypes;
    if (!source.weaponGroups?.length) delete source.weaponGroups;

    if (source.properties?.length === 0) {
      delete source.properties;
    }

    if (!source.class) delete source.class;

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

    // Remove held option if type changed to natural attack
    if (changed.system.subType === "natural") {
      changed.system.held = null;
    }
  }

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.proficient ??= false;
    this.broken ??= false;
    this.held ??= "1h";
    this.enh ??= null;
    this.technology ??= false;

    this.masterwork ??= false;
    if (this.enh > 0) this.masterwork = true;
    // Natural attacks and some others can't be masterwork
    if (!["weapon", "item", "misc"].includes(this.subType)) {
      this.masterwork = false;
    }

    this.properties ??= new Set();

    // Init weapon-like type if missing
    if (this.subType === "weapon") {
      this.weapon ??= {};
      this.weapon.category ||= "simple";
      this.weapon.type ||= "light";
    }

    this.baseTypes ??= new Set();
    this.weaponGroups ??= new Set();
  }

  // SYSTEM FUNCTION OVERRIDES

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
   * Get Component Enhancement Modifier
   *
   * Adjustment to virtual enhancement bonus for determining cost.
   *
   * Called by {@link getEnhancement} and {@link getEnhancementCost}
   *
   * @experimental
   * @internal
   * @returns {number}
   */
  _getComponentEnhancementMod() {
    let enhMod = 0;

    if (this.mods) {
      for (const mod of Object.values(this.mods)) {
        if (mod.price?.enh) {
          enhMod += mod.price.enh;
        }
      }
    }

    return enhMod;
  }

  /**
   * @inheritDoc
   */
  getProficiency(weapon = true) {
    if (!weapon) throw new Error("Attacks do not support non-weapon proficiency");

    return this.isProficient;
  }

  // MODEL SPECIFIC GETTERS

  /**
   * Pretend-physical item.
   *
   * Used in action handling only.
   *
   * @type {boolean}
   */
  get isQuasiPhysical() {
    return ["weapon", "item"].includes(this.subType);
  }

  /**
   * Is pretend broken?
   *
   * @see {@link pf1.models.item.abstract.PhysicalItemModel.isBroken}
   * @type {boolean}
   */
  get isBroken() {
    if (!this.isQuasiPhysical) return false;
    return this.broken === true;
  }

  /**
   * @inheritDoc
   */
  get isProficient() {
    if (this.proficient) return true;

    // Non-weapon attacks always proficient
    if (this.subType !== "weapon") return true;

    return this.parent.actor?.hasWeaponProficiency?.(this.parent) ?? true;
  }

  /**
   * Creates attack from provided item.
   *
   * @remarks - Only supports weapon item type.
   * @param {pf1.documents.ItemPF} item - Source item
   * @throws {Error} - On unsupported type
   * @returns {{type:"attack", system:AttackData}} - Attack item data
   */
  static fromItem(item) {
    if (item.type !== "weapon") throw new Error(`Unsupported item type "${item.type}"`);

    const srcData = item.toObject().system;

    // Convert single-use to 1 max charge
    const uses = srcData.uses ?? {};
    if (uses.per === "single") {
      uses.per = "charges";
      uses.maxFormula = "1";
    }

    // Get attack template
    const attackItem = {
      name: item.name,
      type: "attack",
      img: item.img,
      system: {
        subType: "weapon",
        weapon: {
          category: srcData.subType,
          type: srcData.weaponSubtype,
        },
        description: {
          value: `<div>@Embed[${foundry.utils.buildRelativeUuid(item, item.actor)} cite=false caption=false]</div>`,
        },
        held: srcData.held,
        masterwork: srcData.masterwork,
        proficient: srcData.proficient,
        enh: srcData.enh,
        broken: item.system.isBroken,
        technology: srcData.technology,
        timeworn: srcData.timeworn,
        cursed: srcData.cursed,
        artifact: srcData.artifact,
        baseTypes: srcData.baseTypes,
        tags: srcData.tags,
        ammo: srcData.ammo,
        weaponGroups: srcData.weaponGroups,
        actions: srcData.actions ?? {},
        material: srcData.material,
        alignments: srcData.alignments,
        notes: srcData.notes,
        mods: srcData.mods, // TODO: Remove incompatible mods
      },
    };

    // Ensure action IDs are correct
    for (const [actionId, action] of Object.entries(attackItem.system.actions)) {
      action._id = actionId;
    }

    return attackItem;
  }

  /** @inheritDoc */
  get capabilities() {
    const canFinesse = this.properties.has("fin") || (this.subType === "weapon" && this.weapon.type === "light");

    return {
      ...super.capabilities,
      canFinesse,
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

    labels.subType = pf1.config.attackTypes[this.subType];

    if (this.subType === "weapon") {
      // Type and subtype labels
      const wcat = this.weapon?.category || "simple";
      const wtype = this.weapon?.type || "light";

      labels.weapon ??= {};
      const cat = pf1.config.weaponTypes[wcat];
      labels.weapon.category = cat?._label;
      labels.weapon.type = cat?.[wtype];

      labels.properties = [...this.properties].map((id) => pf1.config.weaponProperties[id] || id);
    }

    // Add weapon groups
    if (this.weaponGroups.base?.size) {
      const groups = this.weaponGroups.names;
      labels.weaponGroups = pf1.utils.i18n.join(groups);
    }

    // Add weapon properties as specials
    if (this.properties?.size) {
      const specials = [...this.properties].map((key) => pf1.config.weaponProperties[key] || key);

      labels.weaponSpecials = pf1.utils.i18n.join(specials);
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
    placeholder = true,
    container = true,
  } = {}) {
    const headerContent = header
      ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1/templates/items/description/attack-header.hbs", {
          ...data,
          ...(await this._getDescriptionData({ rollData, actionId, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    let bodyContent = "";
    if (body) {
      bodyContent = this.description.value;
      if (!bodyContent?.length && placeholder) {
        const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
        bodyContent = noDesc;
      }

      if (container) {
        const elem = document.createElement("section");
        elem.classList.add("description-body");
        elem.innerHTML = bodyContent;
        bodyContent = elem.outerHTML;
      }
    }

    return headerContent + bodyContent;
  }
}
