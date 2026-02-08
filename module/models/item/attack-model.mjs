import { ActionItemModel } from "./action-item-model.mjs";

/**
 * @hideconstructor
 */
export class AttackModel extends ActionItemModel {
  /**
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "attack",
    label: "CONFIG.Item.typeLabels.attack",
    classAssociation: true,
  });

  /**
   * @hidden
   * @override
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      weapon: new fields.SchemaField(
        {
          category: new fields.StringField({ ...optional }),
          type: new fields.StringField({ ...optional }),
        },
        { ...optional }
      ),
      proficient: new fields.BooleanField({ ...optional }), // Forced proficiency
      masterwork: new fields.BooleanField({ ...optional }),
      enh: new fields.NumberField({ integer: true, nullable: true, min: 0, ...optional }),
      held: new fields.StringField({ ...optional }),
      broken: new fields.BooleanField({ ...optional }),
      baseTypes: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      weaponGroups: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      properties: new fields.TypeDataField(new fields.BooleanField(), { ...optional }),
      class: new fields.StringField({ ...optional }), // Associated class
      ...pf1.models.item.factory.material(),
      ...pf1.models.item.factory.ammo(),
      ...pf1.models.item.factory.resource(),
    };

    delete schema.tag; // No tag for attacks

    delete schema.showInCombat; // Attacks always show in combat tab

    // Attacks don't have changes tab content
    delete schema.changes;
    delete schema.changeFlags;
    delete schema.contextNotes;
    delete schema.di;
    delete schema.dv;
    delete schema.ci;
    delete schema.dr;
    delete schema.eres;
    delete schema.creatureTypes;
    delete schema.creatureSubtypes;
    delete schema.classSkills;
    delete schema.languages;
    delete schema.weaponProf;
    delete schema.armorProf;
    delete schema.alignmentChange;

    return schema;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.proficient === false) delete source.proficient;
    if (source.broken === false) delete source.broken;
    if (source.masterwork === false) delete source.masterwork;
    if (!source.enh) delete source.enh;
    if (source.held === "1h") delete source.held;

    if (source.weapon) {
      if (!source.weapon.category) delete source.weapon.category;
      if (!source.weapon.type) delete source.weapon.type;
    }
    if (foundry.utils.isEmpty(source.weapon)) delete source.weapon;

    if (!source.baseTypes?.length) delete source.baseTypes;
    if (!source.weaponGroups?.length) delete source.weaponGroups;

    if (source.properties) {
      for (const [key, value] of Object.entries(source.properties)) {
        if (value !== true) delete source.properties[key];
      }
    }

    if (!source.class) delete source.class;

    if (source.uses) {
      if (source.uses.per) {
        // Nothing
      } else if (source.uses.source) {
        // Nothing
      } else {
        source.uses = {};
      }
    }

    super.pruneData(source);
  }

  /**
   * @hidden
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);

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
    this.masterwork ??= false;
    this.enh ??= null;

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
   * @see {@link pf1.documents.item.ItemPhysicalPF.isBroken}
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
   * @param {Item} item - Source item
   * @throws {Error} - On unsupported type
   * @returns {object} - Attack item data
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
          value: `<p>@Embed[${item.getRelativeUUID(item.actor)} cite=false caption=false]</p>`,
        },
        held: srcData.held,
        masterwork: srcData.masterwork,
        proficient: srcData.proficient,
        enh: srcData.enh,
        broken: item.system.isBroken,
        timeworn: srcData.timeworn,
        cursed: srcData.cursed,
        artifact: srcData.artifact,
        baseTypes: srcData.baseTypes,
        tags: srcData.tags,
        ammo: srcData.ammo,
        weaponGroups: srcData.weaponGroups,
        actions: srcData.actions ?? [],
        material: srcData.material,
        alignments: srcData.alignments,
        attackNotes: srcData.attackNotes ?? [],
        effectNotes: srcData.effectNotes ?? [],
      },
    };

    // Ensure action IDs are correct and unique
    for (const action of attackItem.system.actions) {
      action._id = foundry.utils.randomID(16);
    }

    return attackItem;
  }
}
