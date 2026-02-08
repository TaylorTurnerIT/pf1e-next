import { BaseCharacterModel } from "./base-character-model.mjs";
import { RollPF } from "@dice/roll.mjs";
import { fixFields } from "../utils.mjs";

/**
 * NPC actor data model
 *
 * @hideconstructor
 */
export class NPCModel extends BaseCharacterModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    const schema = super.defineSchema();

    const optional = { required: false, initial: undefined };

    schema.details.fields.cr = new fields.SchemaField(
      {
        base: new fields.NumberField({ ...optional, integer: true, min: 0 }),
        offset: new fields.NumberField({ ...optional, integer: true, min: 0 }),
      },
      { ...optional }
    );
    fixFields(schema.details);

    // Add Lite Sheet fields
    // BAB
    schema.attributes.fields.bab = new fields.SchemaField(
      {
        value: new fields.NumberField({
          ...optional,
          integer: true,
          nullable: true,
        }),
      },
      { ...optional }
    );
    fixFields(schema.attributes);

    // AC
    schema.attributes.fields.ac.fields.normal.fields.value = new fields.NumberField({
      ...optional,
      integer: true,
      nullable: true,
    });
    fixFields(schema.attributes.fields.ac.fields.normal);

    // CMD
    schema.attributes.fields.cmd.fields.value = new fields.NumberField({
      ...optional,
      integer: true,
      nullable: true,
    });
    fixFields(schema.attributes.fields.cmd);

    return schema;
  }

  /**
   * @category Foundry API
   * @hidden
   * @override
   */
  static migrateData(source) {
    // Migrate old plain CR
    const cr = source.details?.cr;
    if (cr) {
      if (typeof cr === "number") {
        source.details.cr = { offset: pf1.utils.CR.getStep(cr) };
      } else if (cr === null) {
        source.details.cr = { offset: pf1.utils.CR.getStep(1) };
      }

      // Migrate base CR
      const crBase = source.details.cr?.base;
      if (Number.isFinite(crBase) && crBase >= 0 && source.details.cr.offset === undefined) {
        const baseStep = pf1.config.crSteps.indexOf(crBase % 1) || 0;
        source.details.cr.offset = baseStep + pf1.utils.CR.getStep(Math.floor(crBase));
      }
    }

    return super.migrateData(source);
  }

  /**
   * @category Foundry API
   * @hidden
   * @override
   * @param {object} data - Creation data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    const tokenUpdate = {};

    if (data.prototypeToken?.disposition === undefined) {
      const disposition = game.settings.get("pf1", "npcDisposition");
      if (disposition !== "NONE") {
        tokenUpdate.disposition = CONST.TOKEN_DISPOSITIONS[disposition];
      }
    }

    if (!foundry.utils.isEmpty(tokenUpdate)) {
      this.parent.prototypeToken.updateSource(tokenUpdate);
    }
  }

  /**
   * @hidden
   * @override
   */
  prepareBaseData() {
    // Is Lite sheet
    // Must be defined before call to super
    Object.defineProperties(this, {
      _isLite: {
        value: this.parent.flags.core?.sheetClass === "pf1.ActorSheetPFNPCLite",
        enumerable: false,
        writable: false,
        configurable: false,
      },
    });

    super.prepareBaseData();

    this.details.cr.total = this.getCR();

    // Lite sheet correction
    if (this._isLite) {
      // TODO: Move this to change preparation?
      const userAC = this.attributes.ac.normal.value;
      if (userAC) {
        this.attributes.cmd.total -= userAC;
        this.attributes.cmd.flatFootedTotal -= userAC;
      }
    }
  }

  _initializeBaseValues() {
    super._initializeBaseValues();

    this.details.cr ??= {};
    this.details.cr.base ??= 0;
    this.details.cr.offset ??= 0;

    // Lite sheet values
    if (this._isLite) {
      const attr = this.attributes;
      attr.ac.normal.value ??= null;
      attr.ac.normal.total = attr.ac.normal.value ?? 10;
      // Only for defense card's sake
      attr.ac.touch.total = attr.ac.normal.total;
      attr.ac.flatFooted.total = attr.ac.normal.total;

      attr.bab.value ??= null;
      attr.bab.total = attr.bab.value ?? 0;

      attr.cmd.value ??= null;
      attr.cmd.total = attr.cmd.value ?? 10;
      attr.cmd.flatFootedTotal = attr.cmd.total;

      attr.init.value ??= null;
      attr.init.total = attr.init.value ?? 0;
    }
  }

  /**
   * @hidden
   * @override
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Reset CR
    // Why?
    this.details.cr.total = this.getCR();

    // Reset experience value
    let newXP = 0;
    const crTotal = this.details.cr.total ?? 1;
    newXP = pf1.utils.CR.getXP(crTotal);
    this.details.xp.value = newXP;
  }

  /** @inheritDoc */
  finalize() {
    super.finalize();

    // Lite sheet values
    if (this._isLite) {
      // Add .value for NPC lite sheet
      // This overwrites all other modifications
      const bab = this.attributes.bab;
      if (bab.value) bab.total += bab.value;

      const attr = this.attributes;

      // Reset CMD, otherwise inherits BAB
      attr.cmd.total = attr.cmd.value ?? 10;
      attr.cmd.flatFootedTotal = attr.cmd.total;
    }
  }

  /**
   * Get challenge rating.
   * Applies CR offset modifications from templates.
   *
   * @returns {number} - CR
   */
  getCR() {
    const base = this.details.cr.offset ?? 0;

    // Gather CR from templates
    const templates = this.parent.itemTypes.feat.filter((item) => item.subType === "template" && item.isActive);

    let crChange = 0;
    for (const item of templates) {
      const crOffset = item.system.crOffset;
      if (!crOffset) continue;
      try {
        const mod = RollPF.safeRollSync(crOffset, item.getRollData()).total;
        crChange += mod;
      } catch (err) {
        console.error("Invalid CR offset formula: %s\nIn item:", crOffset, item, "\n", err);
      }
    }

    // Get the final CR
    return pf1.utils.CR.fromStep(base + crChange);
  }

  /**
   * @inheritDoc
   * @remarks If NPC proficiencies is not enabled, this always returns true.
   */
  hasArmorProficiency(item) {
    // Assume NPCs to be proficient with their armor
    return pf1.settings.npcProficiencies ? super.hasArmorProficiency(item) : true;
  }

  /**
   * @inheritDoc
   * @remarks If NPC proficiencies is not enabled, this always returns true.
   */
  hasWeaponProficiency(item, options = {}) {
    // Assume NPCs to be proficient with their weapon
    return pf1.settings.npcProficiencies ? super.hasWeaponProficiency(item, options) : true;
  }

  static pruneData(source) {
    if (source.attributes?.ac?.normal?.value === null) {
      delete source.attributes.ac.normal.value;
    }
    if (source.attributes?.cmd?.value === null) {
      delete source.attributes.cmd.value;
    }

    return super.pruneData(source);
  }
}
