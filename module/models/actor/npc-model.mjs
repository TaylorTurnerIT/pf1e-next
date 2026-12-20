import * as PF1CONST from "../../const.mjs";
import { BaseCharacterModel } from "./abstract/base-character-model.mjs";
import { RollPF } from "@dice/roll.mjs";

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

    schema.details.extendFields({
      cr: new fields.SchemaField(
        {
          base: new fields.NumberField({ ...optional, integer: true, min: 0 }),
          offset: new fields.NumberField({ ...optional, integer: true, min: 0 }),
        },
        { ...optional },
      ),
    });

    // Add Lite Sheet fields
    // BAB
    schema.attributes.extendFields({
      bab: new fields.SchemaField(
        {
          value: new fields.NumberField({
            ...optional,
            integer: true,
            nullable: true,
          }),
        },
        { ...optional },
      ),
    });

    // AC
    schema.attributes.fields.ac.fields.normal.extendFields({
      value: new fields.NumberField({
        ...optional,
        integer: true,
        nullable: true,
      }),
    });

    // CMD
    schema.attributes.fields.cmd.extendFields({
      value: new fields.NumberField({
        ...optional,
        integer: true,
        nullable: true,
      }),
    });

    return schema;
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static migrateData(source, ...args) {
    // Migrate old plain CR
    const cr = source.details?.cr;
    if (cr) {
      if (typeof cr === "number") {
        source.details.cr = { offset: pf1.utils.CR.getStep(cr) };
      }
      else if (cr === null) {
        source.details.cr = { offset: pf1.utils.CR.getStep(1) };
      }

      // Migrate base CR
      const crBase = source.details.cr?.base;
      if (Number.isFinite(crBase) && crBase >= 0 && source.details.cr.offset === undefined) {
        const baseStep = pf1.config.crSteps.indexOf(crBase % 1) || 0;
        source.details.cr.offset = baseStep + pf1.utils.CR.getStep(Math.floor(crBase));
      }
    }

    return super.migrateData(source, ...args);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   * @param {object} data - Creation data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    const tokenUpdate = {};

    if (data.prototypeToken?.disposition === undefined) {
      const disposition = game.settings.get(PF1CONST.SYSTEM_ID, "npcDisposition");
      if (disposition !== "NONE") {
        tokenUpdate.disposition = CONST.TOKEN_DISPOSITIONS[disposition];
      }
    }

    if (!foundry.utils.isEmpty(tokenUpdate)) {
      this.parent.prototypeToken.updateSource(tokenUpdate);
    }
  }

  /**
   * @override
   * @hidden
   */
  prepareBaseData() {
    // Is Lite sheet
    // Must be defined before call to super
    Object.defineProperties(this, {
      _isLite: {
        value: this.parent.flags.core?.sheetClass === "pf1.NPCLiteSheetPF",
        enumerable: false,
        writable: false,
        configurable: false,
      },
    });

    super.prepareBaseData();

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

      attr.cmd.value ??= null;
      attr.cmd.total = attr.cmd.value ?? 10;
      attr.cmd.flatFootedTotal = attr.cmd.total;
    }
  }

  /** @inheritDoc */
  _prepareChangeFlags() {
    super._prepareChangeFlags();

    // NPCs get EitR only if the setting is set to all
    if (pf1.settings.eitr === "all") {
      for (const flag of pf1.config.elephantInTheRoom)
        this.parent.changeFlags.add(flag);
    }
  }

  /**
   * @override
   * @hidden
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Set CR
    this.details.cr.total = this.getCR();

    // Reset experience value
    const crTotal = this.details.cr.total ?? 1;
    this.details.xp.value = pf1.utils.CR.getXP(crTotal);
  }

  /** @inheritDoc */
  _finalizeData() {
    super._finalizeData();

    // Lite sheet values
    if (this._isLite) {
      // Add .value for NPC lite sheet
      const attr = this.attributes;

      // Reset CMD, otherwise inherits BAB
      attr.cmd.total = attr.cmd.value ?? 10;
      attr.cmd.flatFootedTotal = attr.cmd.total;
    }
  }

  /** @inheritDoc  */
  _prepareChanges(changes) {
    super._prepareChanges(changes);

    const attr = this.attributes;

    // Add base override
    if (attr.bab.value) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: "@attributes.bab.value",
          operator: "add",
          target: "bab",
          type: "base",
          flavor: _loc("PF1.ModifierType.base"),
        }),
      );
    }

    if (attr.init.value) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: "@attributes.init.value",
          operator: "add",
          target: "init",
          type: "base",
          flavor: _loc("PF1.ModifierType.base"),
        }),
      );
    }
  }

  /**
   * Get challenge rating.
   * Applies CR offset modifications from templates.
   *
   * @param [options]
   * @param {boolean} [options.step]
   * @returns {number} - CR
   */
  getCR({ step = false } = {}) {
    const base = this.details.cr.offset;

    // Gather CR from templates
    const templates = this.parent.itemTypes.feat.filter((item) => item.subType === "template" && item.isActive);

    let crChange = 0;
    for (const item of templates) {
      const crOffset = item.system.crOffset;
      if (!crOffset) continue;
      try {
        const mod = RollPF.safeRollSync(crOffset, item.getRollData()).total;
        crChange += mod;
      }
      catch (err) {
        console.error("Invalid CR offset formula: %s\nIn item:", crOffset, item, "\n", err);
      }
    }

    if (step) return base + crChange;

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

  /**
   * Generate cacheable data for compendium browser
   *
   * @returns {object}
   */
  _getCompendiumCache() {
    const cr = pf1.utils.CR.getStep(this.details.cr.total);

    if (cr === this.details.cr.offset) return null;
    if (!cr) return null;

    return {
      cr,
    };
  }
}
