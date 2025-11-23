import { PreparedModel } from "@models/abstract/prepared-model.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

export class SpellbookModel extends CompactingMixin(PreparedModel) {
  spontaneous = false;
  prepared = false;
  pure = false;
  hybrid = false;

  static defineSchema() {
    const { fields } = foundry.data;

    const optional = { required: false, initial: undefined };

    return {
      name: new fields.StringField({ ...optional }),
      inUse: new fields.BooleanField({ required: false, initial: false }),
      castPerDayAllOffsetFormula: new pf1.models.fields.FormulaField(),
      preparedAllOffsetFormula: new pf1.models.fields.FormulaField(),
      casterType: new fields.StringField({ required: false, initial: "high" }),
      kind: new fields.StringField({ ...optional }),
      class: new fields.StringField({ required: false, blank: true, initial: "" }),
      cl: new fields.SchemaField(
        {
          formula: new pf1.models.fields.FormulaField(),
          offsetFormula: new pf1.models.fields.FormulaField(),
        },
        { ...optional }
      ),
      concentrationFormula: new pf1.models.fields.FormulaField(),
      concentrationNotes: new fields.StringField(),
      clNotes: new fields.StringField(),
      ability: new fields.StringField({ ...optional, initial: "int" }),
      autoSpellLevelCalculation: new fields.BooleanField({ required: false, initial: true }),
      autoSpellLevels: new fields.BooleanField({ required: false, initial: true }),
      psychic: new fields.BooleanField({ required: false, initial: false }),
      arcaneSpellFailure: new fields.BooleanField({ required: false, initial: true }),
      hasCantrips: new fields.BooleanField({ required: false, initial: true }),
      mode: new fields.StringField({ ...optional, initial: "spontaneous" }),
      baseDCFormula: new pf1.models.fields.FormulaField(),
      spellPoints: new fields.SchemaField(
        {
          useSystem: new fields.BooleanField({ required: false, initial: false }),
          value: new fields.NumberField({ integer: true, min: 0, initial: 0 }),
          maxFormula: new pf1.models.fields.FormulaField(),
          restoreFormula: new pf1.models.fields.FormulaField(),
        },
        { ...optional }
      ),
      levels: new fields.TypedObjectField(
        new fields.SchemaField({
          castPerDayOffsetFormula: new pf1.models.fields.FormulaField(),
          preparedOffsetFormula: new pf1.models.fields.FormulaField(),
          // Base, used when auto-slots are disabled
          base: new fields.NumberField({ ...optional, min: 0, integer: true }),
        }),
        {
          required: false,
          initial: () => {
            const levels = {};
            for (let level = 0; level < 10; level++) {
              levels[level] = {};
            }
            return levels;
          },
          validateKey: (key) => {
            if (!/^\d+$/.test(key)) {
              throw new Error("Spell level key can only be a number.");
            }
          },
        }
      ),
      spellSlotAbilityBonusFormula: new pf1.models.fields.FormulaField(),
      domainSlotValue: new fields.NumberField({ integer: true, min: 0, initial: 0 }),
      noAbilityLimit: new fields.BooleanField({ ...optional }),
    };
  }

  /** @override */
  static migrateData(source) {
    // ⚠️ .cl.base merging to .cl.formula migration removed
    // It was added back on 2020-12-11 (0.76.8)
    // But would cause infinite migration loop adding the old value in until pruning was run.

    // ⚠️ .inUse migration removed
    // It was added back on 2022-01-22
    // It enabled spellbooks some spells were for.

    // Remove inconsistently used .spontaneous permanently recorded boolean
    // Added with PF1 v10
    if (source.spontaneous !== undefined) {
      const wasSpontaneous = source.spontaneous;

      const usesAuto = source.autoSpellLevelCalculation ?? false;
      const usesSpellpoints = source.spellPoints?.useSystem === true;
      if (!usesAuto && !usesSpellpoints) {
        // Set prep type to match old spontaneous toggle
        source.spellPreparationMode ??= wasSpontaneous ? "spontaneous" : "prepared";

        // Set progression type to high to match old behaviour
        source.casterType ??= "high";
      }
    }

    // Convert .spellPreparationMode to .mode
    // Added with PF1 vNEXT
    if (source.spellPreparationMode && !source.mode) {
      source.mode = source.spellPreparationMode;
    }

    // Convert .cl.autoSpellLevelCalculationFormula to .cl.offsetFormula
    // Added with PF1 vNEXT
    if (source.cl?.autoSpellLevelCalculationFormula?.length && !("offsetFormula" in source.cl)) {
      source.cl ??= {};
      source.cl.offsetFormula ??= source.cl.autoSpellLevelCalculationFormula;
    }

    // Convert .spells.spell# to .levels.#
    // Added with PF1 vNEXT
    if (source.spells && !source.levels) {
      source.levels = {};
      for (const [key, levelData] of Object.entries(source.spells)) {
        const level = parseInt(/\d+/.exec(key)[0]);
        if (Number.isFinite(level) && level >= 0) {
          source.levels[level] = levelData;
        }
      }
    }

    // Remove redundant base DC formula
    // Added with PF1 vNEXT
    if (source.baseDCFormula === "10 + @sl + @ablMod") {
      delete source.baseDCFormula;
    }

    return super.migrateData(source);
  }

  /**
   * @deprecated
   */
  get spells() {
    foundry.utils.logCompatibilityWarning("Spellbook#spells is deprecated in favor of Spellbook#levels", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    const spells = {};
    for (const [key, levelData] of Object.entries(this.levels)) {
      spells[`spell${key}`] = levelData;
    }
    return spells;
  }

  /**
   * @deprecated
   */
  get spellPreparationMode() {
    foundry.utils.logCompatibilityWarning("Spellbook#spellPreparationMode is deprecated in favor of Spellbook#mode", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.mode;
  }

  /** @type {string} */
  #id;

  set id(value) {
    this.#id ??= value;
  }

  /**
   * Book ID
   */
  get id() {
    return this.#id;
  }

  #spontaneous = false;
  #prepared = false;

  prepareData() {
    this.concentration ??= {};
    this.concentration.total = 0;
    this.domainSlotValue ??= 0;

    this.noAbilityLimit ??= false;

    this.cl ??= {};
    this.cl.total = 0;

    this.spellPoints ??= {};
    this.spellPoints.useSystem ??= false;
    this.spellPoints.value ??= 0;

    // Deprecations
    Object.defineProperty(this.cl, "autoSpellLevelCalculationFormula", {
      get() {
        foundry.utils.logCompatibilityWarning(
          "Spellbook#cl#autoSpellLevelCalculationFormula is deprecated in favor of Spellbook#cl#offsetFormula",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          }
        );
        return this.offsetFormula;
      },
      enumerable: false,
    });

    // Prepare base level data
    for (const levelData of Object.values(this.levels)) {
      levelData.casts = { unused: 0, max: NaN };
      levelData.known = { unused: 0, max: NaN };
      levelData.preparation = { unused: 0, max: NaN, domain: 0 };
      levelData.domain = { unused: 0, max: this.domainSlotValue };
      levelData.slots = { used: 0, max: NaN }; // Unused?
    }

    // Casts per day table
    /** @type {number[][]} */
    let castsPerDayTables = pf1.config.casterProgression.castsPerDay[this.mode] ?? {};

    // Set caster type to sane default if configuration not found.
    /** @type {keyof typeof pf1.config.caster.type} */
    let casterType = this.casterType;
    if (!castsPerDayTables[casterType]) {
      const keys = Object.keys(castsPerDayTables);
      this.casterType = casterType = keys[0];
      console.debug(`Invalid caster type in spellbook, auto-corrected to "${casterType}\n"`, this);
    }

    castsPerDayTables = castsPerDayTables[casterType];

    this.isSchool = this.kind !== "divine";
    this.hasProgressionChoices = Object.keys(castsPerDayTables).length > 1;
  }

  /**
   * Prepare book data
   *
   * Called by {@link BaseCharacterModel#prepareBaseData()}
   */
  prepareDependentData() {
    const preparation = pf1.config.caster.type[this.mode];
    this.#spontaneous = preparation.spontaneous ?? false;
    this.#prepared = preparation.prepared ?? false;

    const isSpontaneous = this.isSemiSpontaneous;
    const isPrepared = this.isPrepared;
    const isPure = isSpontaneous != isPrepared;
    const isHybrid = !isPure;
    this.spontaneous = isSpontaneous;
    this.prepared = isPrepared;
    this.pure = isPure;
    this.hybrid = isHybrid;
  }

  finalizeData() {
    // Use custom name if present
    if (this.name) this.label = this.name;
    // Get name from class if selected
    else if (this.class) {
      if (this.class === "_hd") this.label = game.i18n.localize("PF1.SpellBookSpelllike");
      else {
        /** @type {ActorPF} */
        const actor = this.parent.parent;
        this.label = actor.classes[this.class]?.name;
      }
    }
    this.label ??= game.i18n.localize(`PF1.SpellBook${this.id.capitalize()}`);
  }

  /** @type {boolean} */
  get isSpontaneous() {
    return this.#spontaneous;
  }

  /** @type {boolean} */
  get isPrepared() {
    return this.#prepared;
  }

  /** @type {boolean} */
  get usesSpellpoints() {
    return this.spellPoints?.useSystem === true;
  }

  /** @type {boolean} */
  get isSemiSpontaneous() {
    return this.isSpontaneous || this.usesSpellpoints;
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.name?.length === 0) delete source.name;
    if (source.preparedAllOffsetFormula?.length === 0) delete source.preparedAllOffsetFormula;
    if (source.spellSlotAbilityBonusFormula?.length === 0) delete source.spellSlotAbilityBonusFormula;
    if (source.noAbilityLimit === false) delete source.noAbilityLimit;
    if (source.psychic === false) delete source.psychic;
    if (source.baseDCFormula?.length === 0) delete source.baseDCFormula;
    if (source.castPerDayAllOffsetFormula?.length === 0) delete source.castPerDayAllOffsetFormula;
    if (source.cl) {
      if (source.cl.formula?.length === 0) delete source.cl.formula;
      if (source.cl.offsetFormula?.length === 0) delete source.cl.offsetFormula;
    }
    if (source.clNotes?.length === 0) delete source.clNotes;
    if (source.concentrationFormula?.length === 0) delete source.concentrationFormula;
    if (source.concentrationNotes?.length === 0) delete source.concentrationNotes;

    if (source.levels) {
      for (const levelData of Object.values(source.levels)) {
        if (levelData.castPerDayOffsetFormula?.length === 0) delete levelData.castPerDayOffsetFormula;
        if (levelData.preparedOffsetFormula?.length === 0) delete levelData.preparedOffsetFormula;
      }
    }
  }
}
