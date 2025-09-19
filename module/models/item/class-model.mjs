import { CompactingMixin } from "../mixins/compacting-mixin.mjs";

import { ItemChange } from "@component/change.mjs";
import { ItemScriptCall } from "@component/script-call.mjs";
import { ContextNote } from "@component/context-note.mjs";

import { LinkModel } from "@models/components/link-model.mjs";
import { SourceModel } from "../components/source-model.mjs";

import { FormulaField } from "@models/fields/formula-field.mjs";

import { RollPF } from "../../dice/roll.mjs";

export class ClassModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false };
    const optionalString = { ...optional, nullable: false };
    const optionalObject = { ...optional };
    const optionalArray = { ...optional };

    const nonEmpty = { nullable: false, blank: false };

    return {
      // Common
      tag: new fields.StringField({ ...optionalString }),
      subType: new fields.StringField({ ...nonEmpty, initial: "base" }),
      description: new fields.SchemaField(
        {
          value: new fields.HTMLField({ ...optionalString }),
          instructions: new fields.HTMLField({ ...optionalString }),
        },
        { ...optionalObject }
      ),
      tags: new fields.SetField(new fields.StringField({ blank: false }), { ...optionalArray }),
      // Class specific
      level: new fields.NumberField({ integer: true, min: 0, initial: 1, nullable: false }),
      hd: new fields.NumberField({ integer: true, min: 0, initial: 8, nullable: false }), // HD size
      customHD: new FormulaField(), // Custom HD quantity
      hp: new fields.NumberField({ integer: true, min: 0, required: false, nullable: false }), // Total hit points, unneeded with auto hit points
      bab: new fields.StringField({ initial: "low" }),
      babFormula: new FormulaField(),
      skillsPerLevel: new fields.NumberField({ integer: true, initial: 0, min: 0, nullable: false }),
      savingThrows: new fields.SchemaField({
        // TODO: Support additional homebrew saving throws?
        fort: new fields.SchemaField({
          value: new fields.StringField({ initial: "low" }), // Choice
          custom: new FormulaField(), // Custom formula
        }),
        ref: new fields.SchemaField({
          value: new fields.StringField({ initial: "low" }),
          custom: new FormulaField(),
        }),
        will: new fields.SchemaField({
          value: new fields.StringField({ initial: "low" }),
          custom: new FormulaField(),
        }),
      }),
      fc: new fields.SchemaField(
        {
          alt: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, integer: true, initial: 0 }),
              notes: new fields.StringField(),
            },
            { ...optionalObject }
          ),
          hp: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, integer: true, initial: 0 }),
            },
            { ...optionalObject }
          ),
          skill: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, integer: true, initial: 0 }),
            },
            { ...optionalObject }
          ),
        },
        { ...optionalObject }
      ),
      wealth: new FormulaField(), // Starting wealth
      alignment: new fields.StringField(), // Alignment restrictions
      // Common bits to most items
      classSkills: new fields.SetField(new fields.StringField({ blank: false }), { ...optionalArray }),
      // Proficiencies
      languages: new fields.SetField(new fields.StringField({ blank: false }), { ...optionalArray }),
      weaponProf: new fields.SetField(new fields.StringField({ blank: false }), { ...optionalArray }),
      armorProf: new fields.SetField(new fields.StringField({ blank: false }), { ...optionalArray }),
      creatureTypes: new fields.SetField(new fields.StringField(), { ...optionalArray }),
      creatureSubtypes: new fields.SetField(new fields.StringField(), { ...optionalArray }),
      // Casting
      casting: new fields.SchemaField(
        {
          type: new fields.StringField({ ...optionalString }),
          progression: new fields.StringField({ ...optionalString }),
          ability: new fields.StringField({ ...optionalString }),
          spells: new fields.StringField({ ...optionalString }), // Kind
          domain: new fields.NumberField({ required: false, min: 0, integer: true }),
          offset: new fields.NumberField({ required: false, integer: true }),
          cantrips: new fields.BooleanField({ required: false, initial: true }),
        },
        { ...optionalObject }
      ),
      // Changes
      changes: new fields.ArrayField(new fields.EmbeddedDataField(ItemChange), { ...optionalArray }),
      //changeFlags: new fields.SetField(new fields.StringField(), {...optionalArray}),
      changeFlags: new fields.ArrayField(new fields.StringField({ blank: false }), { ...optionalArray }),
      // ER/DR
      ...pf1.models.factory.resistanceFields(),
      di: new fields.ArrayField(new fields.StringField({ blank: false }), { required: false }), // damage immunities
      dv: new fields.ArrayField(new fields.StringField({ blank: false }), { required: false }), // damage vulnerabilities
      ci: new fields.ArrayField(new fields.StringField({ blank: false }), { required: false }), // condition & effect immunities
      // Advanced data
      scriptCalls: new fields.ArrayField(new fields.EmbeddedDataField(ItemScriptCall), { ...optionalArray }),
      contextNotes: new fields.ArrayField(new fields.EmbeddedDataField(ContextNote), { ...optionalArray }),
      flags: new fields.SchemaField(
        {
          boolean: new fields.ObjectField({ ...optionalObject }), // TODO: Make this a SetField
          dictionary: new fields.ObjectField({ ...optionalObject }), // TODO: Make this a TOF
        },
        { ...optionalObject }
      ),
      links: new fields.SchemaField(
        {
          children: new fields.ArrayField(new fields.EmbeddedDataField(LinkModel), { ...optionalArray }),
          classAssociations: new fields.ArrayField(new fields.EmbeddedDataField(LinkModel), { ...optionalArray }),
          supplements: new fields.ArrayField(new fields.EmbeddedDataField(LinkModel), { ...optionalArray }),
        },
        { ...optionalObject }
      ),
      sources: new fields.ArrayField(new fields.EmbeddedDataField(SourceModel), { ...optionalArray }),
    };
  }

  static migrateData(source) {
    if (!source) return;

    // Apply common migrations
    pf1.models.utils.migrate(source);

    if (source.level < 0) source.level = 0;

    // @since Aug 2022 (0.81.3)
    if (typeof source.bab === "number") {
      source.bab = "low";
    }

    // @since Aug 2022 (0.81.3)
    if (source.savingThrows) {
      for (const key of ["fort", "ref", "will"]) {
        const save = source.savingThrows[key];
        if (typeof save?.value === "number") {
          save.value = "low";
        }
      }
    }

    // @since PF1 v10
    if (source.casting?.domainSlots !== undefined) {
      source.casting.domain ??= source.casting.domainSlots;
    }
  }

  /**
   * @override
   * @param {object} changed
   * @param {object} context
   * @param {User} user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);

    if (changed.sources?.length) {
      changed.sources = changed.sources
        .map((src) => pf1.models.components.SourceModel(src).toObject(true, true))
        .filter((src) => !foundry.utils.isEmpty(src));
    }
  }

  /** @inheritDoc */
  static pruneData(data) {
    if (!data) return;

    if (!(data.babFormula?.length > 0)) delete data.babFormula;
    if (data.bab !== "custom") delete data.babFormula;
    if (!(data.customHD?.length > 0)) delete data.customHD;

    // FCB
    if (data.fc) {
      if (!data.fc.hp?.value) delete data.fc.hp?.value;
      if (foundry.utils.isEmpty(data.fc.hp)) delete data.fc.hp;

      if (!data.fc.skill?.value) delete data.fc.skill?.value;
      if (foundry.utils.isEmpty(data.fc.skill)) delete data.fc.skill;

      if (!data.fc.alt?.value) delete data.fc.alt?.value;
      if (!data.fc.alt?.notes) delete data.fc.alt?.notes;
      if (foundry.utils.isEmpty(data.fc.alt)) delete data.fc.alt;

      if (foundry.utils.isEmpty(data.fc)) delete data.fc;
    }

    if (data.savingThrows) {
      if (data.savingThrows.fort?.value !== "custom") delete data.savingThrows.fort?.custom;
      if (data.savingThrows.ref?.value !== "custom") delete data.savingThrows.ref?.custom;
      if (data.savingThrows.will?.value !== "custom") delete data.savingThrows.will?.custom;
    }

    // Casting
    if (data.casting) {
      if (!data.casting?.type) delete data.casting;
      if (data.casting?.domain === null) delete data.casting.domain;
      if (data.casting?.offset === null) delete data.casting.offset;

      if (foundry.utils.isEmpty(data.casting)) delete data.casting;
    }

    // Wealth & Alignment
    if (!data.wealth) delete data.wealth;
    if (!data.alignment) delete data.alignment;

    // Class associations
    if (data.links) {
      if (foundry.utils.isEmpty(data.links.classAssociations)) delete data.links.classAssociations;
    }

    if (data.sources?.length) {
      for (const src of data.sources) {
        pf1.models.components.SourceModel.pruneData(src);
      }
    }

    if (!(data.hp > 0)) delete data.hp;

    pf1.models.utils.prune(data);
  }

  /** @override */
  prepareBaseData() {
    // Initialize values if missing. Done here instead of the datamodel to avoid unnecessary storage of the initial value.
    this.description ??= {};
    this.fc ??= {};
    this.fc.alt ??= {};
    this.fc.skill ??= {};
    this.fc.hp ??= {};
    this.casting ??= {};
    this.flags ??= {};
    this.links ??= {};
    this.links.classAssociations ??= [];
    this.links.children ??= [];
    this.links.supplements ??= [];
    this.classSkills ??= new Set();

    this.tags ??= [];
    this.sources ??= [];
    this.contextNotes ??= [];
    this.scriptCalls ??= [];
    this.changes ??= [];
    this.languages ??= [];
    this.weaponProf ??= [];
    this.armorProf ??= [];
    this.creatureTypes ??= [];
    this.creatureSubtypes ??= [];

    // Soft fill default casting details when missing
    if (this.casting.type) {
      this.casting.progression ??= "high";
      this.casting.ability ??= "int";
      this.casting.spells ??= "arcane";
      this.casting.domain ??= 1;
      this.casting.cantrips ??= true;
    }

    // Set hitDice and mythicTier
    const isMythic = this.subType === "mythic";
    if (isMythic) {
      this.mythicTier = this.level;
      this.hitDice = 0;
    } else {
      this.mythicTier = 0;
      if (this.customHD?.length > 0) {
        const rollData = { item: { level: this.level }, level: this.level };
        this.hitDice = RollPF.safeRollSync(this.customHD, rollData).total;
      } else {
        this.hitDice = this.level;
      }
    }

    const useFractional = game.settings.get("pf1", "useFractionalBaseBonuses");

    // Prepare base save
    const saveFormulas = useFractional
      ? pf1.config.classFractionalSavingThrowFormulas
      : pf1.config.classSavingThrowFormulas;

    for (const save of Object.keys(pf1.config.savingThrows)) {
      const classType = this.subType || "base";
      let formula;
      const saveData = this.savingThrows[save];
      const saveType = saveData.value;
      if (saveType === "custom") {
        formula = saveData.custom || "0";
      } else {
        formula = saveFormulas[classType][saveType];
      }
      if (formula == null) formula = "0";
      const total = RollPF.safeRollSync(formula, { level: this.level, hitDice: this.hitDice }).total;
      saveData.base = total;
      if (useFractional) saveData.good = saveFormulas[classType].goodSave === true && saveType === "high";
    }

    // Prepare BAB
    const babFormulas = useFractional ? pf1.config.classFractionalBABFormulas : pf1.config.classBABFormulas;

    let formula;
    if (this.bab === "custom") {
      formula = this.babFormula || "0";
    } else {
      formula = babFormulas[this.bab] || "0";
    }
    this.babBase = RollPF.safeRollSync(formula, { level: this.level, hitDice: this.hitDice }).total;
  }

  getLabels(labels, { rollData, isolated } = {}) {
    labels.subType = pf1.config.classTypes[this.subType];

    labels.bab = pf1.config.classBAB[this.bab];
    labels.saves = {
      fort: pf1.config.classSavingThrows[this.savingThrows.fort.value],
      ref: pf1.config.classSavingThrows[this.savingThrows.ref.value],
      will: pf1.config.classSavingThrows[this.savingThrows.will.value],
    };

    if (this.subType !== "mythic") labels.hitDie = game.i18n.format("PF1.DieSize", { size: this.hd });

    labels.hasFCB = this.fc.hp > 0 || this.fc.skill > 0 || this.fc.alt > 0;

    // Remove labels that are meaningless for classes
    delete labels.activation;

    return labels;
  }
}
