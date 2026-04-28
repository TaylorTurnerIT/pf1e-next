import { PreparedModel } from "@models/abstract/prepared-model.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { RollPF } from "@dice/roll.mjs";

class SpellRanges {
  close;
  medium;
  long;

  constructor(cl) {
    this.close = pf1.utils.calculateRange(null, "close", { cl })[0];
    this.medium = pf1.utils.calculateRange(null, "medium", { cl })[0];
    this.long = pf1.utils.calculateRange(null, "long", { cl })[0];
  }
}

// cSpell:ignore concn

/**
 * Spellbook Model
 */
export class SpellbookModel extends CompactingMixin(PreparedModel) {
  spontaneous = false;
  prepared = false;
  pure = false;
  hybrid = false;
  #spontaneous = false;
  #prepared = false;

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    const optional = { required: false, initial: undefined };

    return {
      name: new fields.StringField({ ...optional }),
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
        { ...optional },
      ),
      concentrationFormula: new pf1.models.fields.FormulaField(),
      concentrationNotes: new fields.StringField(),
      clNotes: new fields.StringField(),
      ability: new fields.StringField({ ...optional, initial: "int" }),
      autoSlots: new fields.BooleanField({ required: false, initial: true }),
      abilityScoreBonusSlots: new fields.BooleanField({ required: false, initial: true }),
      asf: new fields.BooleanField({ required: false, initial: true }),
      hasCantrips: new fields.BooleanField({ required: false, initial: true }),
      limitedCantrips: new fields.BooleanField({ required: false, initial: undefined }),
      mode: new fields.StringField({ ...optional, initial: "spontaneous" }),
      baseDCFormula: new pf1.models.fields.FormulaField(),
      spellPoints: new fields.SchemaField(
        {
          useSystem: new fields.BooleanField({ required: false, initial: false }),
          value: new fields.NumberField({ integer: true, min: 0, initial: 0 }),
          maxFormula: new pf1.models.fields.FormulaField(),
          restoreFormula: new pf1.models.fields.FormulaField(),
        },
        { ...optional },
      ),
      levels: new fields.TypedObjectField(
        new fields.SchemaField({
          value: new fields.NumberField({ integer: true, min: 0, required: false }),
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
        },
      ),
      spellSlotAbilityBonusFormula: new pf1.models.fields.FormulaField(),
      domainSlotValue: new fields.NumberField({ integer: true, min: 0, initial: 0 }),
      noAbilityLimit: new fields.BooleanField({ ...optional }),
      restrictions: new fields.SetField(new fields.StringField({ blank: false })),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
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

      const usesAuto = source.autoSlots ?? false;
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

    // Property .psychic is going away, migrate to .kind
    // Added with PF1 vNEXT
    if (source.psychic && source.kind === undefined) {
      source.kind = "psychic";
    }

    // Migrate arcaneSpellFailure to asf
    // Added with PF1 vNEXT
    if (source.arcaneSpellFailure !== undefined) {
      source.asf = source.arcaneSpellFailure;
    }

    // Migrate autoSpellLevels to abilityScoreBonusSlots
    // Added with PF1 vNEXT
    if (source.autoSpellLevels !== undefined) {
      source.abilityScoreBonusSlots ??= source.autoSpellLevels;
    }

    // Migrate autoSpellLevelCalculation to autoSlots
    // Added with PF1 vNEXT
    if (source.autoSpellLevelCalculation !== undefined) {
      source.autoSlots ??= source.autoSpellLevelCalculation;
    }

    return super.migrateData(source, ...args);
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.name?.length === 0) delete source.name;
    if (source.preparedAllOffsetFormula?.length === 0) delete source.preparedAllOffsetFormula;
    if (source.spellSlotAbilityBonusFormula?.length === 0) delete source.spellSlotAbilityBonusFormula;
    if (source.noAbilityLimit === false) delete source.noAbilityLimit;
    if (source.limitedCantrips === false || source.hasCantrips === false) delete source.limitedCantrips;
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
        // TODO: Prune .value for non-prepared
      }
    }
  }

  /**
   * @deprecated - Use {@link autoSlots} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @type {boolean}
   */
  get autoSpellLevelCalculation() {
    foundry.utils.logCompatibilityWarning(
      "Spellbook#autoSpellLevelCalculation is deprecated in favor of Spellbook#autoSlots",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    return this.autoSlots;
  }

  /**
   * @deprecated - Use {@link abilityScoreBonusSlots} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @type {number}
   */
  get autoSpellLevels() {
    foundry.utils.logCompatibilityWarning(
      "Spellbook#autoSpellLevels is deprecated in favor of Spellbook#abilityScoreBonusSlots",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      },
    );

    return this.abilityScoreBonusSlots;
  }

  /**
   * @deprecated - Use {@link levels} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @type {object}
   */
  get spells() {
    foundry.utils.logCompatibilityWarning("Spellbook#spells is deprecated in favor of Spellbook#levels", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    // Mimic old structure
    const spells = {};
    for (const [key, levelData] of Object.entries(this.levels)) {
      spells[`spell${key}`] = levelData;
    }
    return spells;
  }

  /**
   * @deprecated - Use {@link mode} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @type {keyof typeof pf1.config.caster.type}
   */
  get spellPreparationMode() {
    foundry.utils.logCompatibilityWarning("Spellbook#spellPreparationMode is deprecated in favor of Spellbook#mode", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.mode;
  }

  /**
   * @deprecated - Use {@link kind} instead. To be removed with PF1 vNEXT+1.
   * @category Deprecated
   * @type {boolean}
   */
  get psychic() {
    foundry.utils.logCompatibilityWarning("Spellbook#psychic is deprecated in favor of Spellbook#kind", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });

    return this.kind === "psychic";
  }

  /** @type {string} */
  #id;

  set id(value) {
    this.#id ??= value;
  }

  /**
   * Book ID
   *
   * @type {string}
   */
  get id() {
    return this.#id;
  }

  /** @inheritDoc */
  prepareData() {
    this.concentration ??= {};
    this.concentration.total = 0;
    this.domainSlotValue ??= 0;

    this.noAbilityLimit ??= false;

    this.limitedCantrips ??= false;

    this.cl ??= {};
    this.cl.total = 0;
    this.cl.bonus = 0;
    this.cl.class = 0;

    // @deprecated
    Object.defineProperties(this.cl, {
      autoSpellLevelTotal: {
        get() {
          foundry.utils.logCompatibilityWarning(
            "SpellBookModel.cl.autoSpellLevelTotal is deprecated in favor of SpellBook.cl.class",
            {
              since: "PF1 vNEXT",
              until: "PF1 vNEXT+1",
            },
          );
          return this.class;
        },
        configurable: true,
        enumerable: false,
      },
    });

    this.spellPoints ??= {};
    this.spellPoints.useSystem ??= false;
    this.spellPoints.value ??= 0;

    this.asf = {
      total: 0,
      enabled: this.asf,
    };

    // Deprecations
    Object.defineProperty(this.cl, "autoSpellLevelCalculationFormula", {
      get() {
        foundry.utils.logCompatibilityWarning(
          "Spellbook#cl#autoSpellLevelCalculationFormula is deprecated in favor of Spellbook#cl#offsetFormula",
          {
            since: "PF1 vNEXT",
            until: "PF1 vNEXT+1",
          },
        );
        return this.offsetFormula;
      },
      enumerable: false,
    });

    // Casts per day table
    /** @type {number[][]} */
    let castsPerDayTables = pf1.config.casterProgression.castsPerDay[this.mode];

    // Set caster type to sane default if configuration not found.
    /** @type {keyof typeof pf1.config.caster.type} */
    let casterType = this.casterType;
    if (!castsPerDayTables[casterType]) {
      const origType = casterType;
      casterType = Object.keys(castsPerDayTables)[0];
      console.error(
        `Unsupported progression in spellbook"\nValue "${origType}" auto-corrected to "${casterType}"\n`,
        this,
      );
      return;
    }

    this.hasProgressionChoices = Object.keys(castsPerDayTables).length > 1; // TODO: Move to sheet handling
    castsPerDayTables = castsPerDayTables[casterType];

    this.isSchool = this.kind !== "divine";

    // Prepare level data
    const castingPeak = castsPerDayTables.at(-1);
    this.minSpellLevel = this.hasCantrips ? 0 : 1;
    this.maxSpellLevel = castingPeak.length - 1;

    for (const level of castingPeak.keys()) {
      this.levels[level] ??= {};
      /** @type {SpellLevelInfo} */
      const levelData = this.levels[level];

      // Mark levels outside of expected range as invalid
      levelData.invalid = level < this.minSpellLevel || level > this.maxSpellLevel;

      levelData.value ??= 0;
      levelData.base ??= 0;
      levelData.offset = 0;

      levelData.casts = { unused: 0, max: NaN };

      levelData.known = {
        used: 0,
        max: NaN,
        get remaining() {
          return this.max - this.used;
        },
      };

      levelData.preparation = {
        base: 0, // Pointless?
        used: 0,
        max: NaN,
        domain: 0,
        get remaining() {
          return this.max - this.domain - this.used;
        },
      };

      const domainSlots = this.domainSlotValue;

      // Base slots
      levelData.slots = {
        used: 0,
        max: NaN,
        excess: 0,
        get remaining() {
          return this.max - this.used;
        },
        get infinite() {
          return !Number.isFinite(this.max) && !Number.isNaN(this.max);
        },
      };

      // Domain slots
      levelData.domain = {
        used: 0,
        get remaining() {
          return this.max - this.used;
        },
        max: domainSlots,
        excess: 0,
      };
    }

    // Mark any levels not caught by above as invalid
    for (const levelData of Object.values(this.levels)) {
      levelData.invalid ??= true;
      // .valid getter, may disagree with .invalid since this is more thorough data point
      Object.defineProperties(levelData, {
        valid: {
          get() {
            return !this.invalid && !Number.isNaN(this.max);
          },
        },
      });
    }
  }

  /**
   * Prepare base data
   *
   * Called by BaseCharacterModel#prepareBaseData()
   *
   * @param {string} key - Book ID
   */
  prepareBaseData(key) {
    this.id = key;

    // The following can't be done in prepareData() for some reason
    const preparation = pf1.config.caster.type[this.mode];

    // FIXME: Redundant data
    this.#spontaneous = preparation.spontaneous ?? false;
    this.#prepared = preparation.prepared ?? false;
    const isSpontaneous = this.isSemiSpontaneous;
    const isPrepared = this.isPrepared;
    const isPure = isSpontaneous !== isPrepared;
    const isHybrid = !isPure;
    this.spontaneous = isSpontaneous;
    this.prepared = isPrepared;
    this.pure = isPure;
    this.hybrid = isHybrid;

    if (this.isSpontaneous) this.limitedCantrips = false;

    // Turn off spell points with auto slots
    if (this.autoSlots) this.spellPoints.useSystem = false;

    // Reset range cache
    this.#RANGES = null;
  }

  /**
   * Prepare data dependent on other items.
   */
  _prepareDependentData() {
    const actor = this.parent.parent; // traverse to type model and to actor

    let classLevel = 0;

    // Add HD
    if (this.class === "_hd") {
      classLevel += actor.system.attributes.hd.total;
    }
    // Add class levels
    else if (this.class && this.class in actor.classes) {
      classLevel += actor.classes[this.class]?.unlevel ?? 0;
    }

    // Set auto spell level calculation offset
    let clBonus = 0;
    if (this.autoSlots && this.cl.offsetFormula?.length) {
      const rollData = actor.getRollData();
      // TODO: Move to change system
      clBonus = RollPF.safeRollSync(this.cl.offsetFormula, rollData).total;
    }
    this.cl.classOffset = clBonus;

    classLevel = Math.clamp(classLevel + clBonus, 1, 20); // TODO: EPIC levels
    this.cl.class = classLevel;
  }

  /**
   * @internal
   * @param {pf1.models.components.Change[]} changes
   */
  _prepareChanges(changes) {
    if (!this.id) return;

    const model = this.parent;
    const actor = model.parent;

    const aliases = {
      class: `classes.${this.class}`,
      cl: `spells.${this.id}.cl.total`,
    };

    // CASTER LEVEL
    const clTarget = `cl.book.${this.id}`;

    // Add HD
    if (this.class) {
      if (this.class === "_hd") {
        changes.push(
          new pf1.models.components.MetaChange({
            target: clTarget,
            formula: "@attributes.hd.total",
            flavor: _loc("PF1.HitDie.one"),
          }),
        );
      }
      // Add class levels
      else {
        changes.push(
          new pf1.models.components.MetaChange({
            target: clTarget,
            formula: `@classes.${this.class}.unlevel`,
            flavor: actor.classes[this.class]?.name,
          }),
        );
      }
    }

    // Add from bonus formula
    if (this.cl.formula) {
      const ch = new pf1.models.components.MetaChange({
        target: clTarget,
        formula: this.cl.formula,
        flavor: _loc("PF1.CasterLevel.Bonus"),
      });
      ch.setAliases(aliases);
      changes.push(ch);
    }

    changes.push(
      new pf1.models.components.MetaChange({
        formula: "-@attributes.energyDrain",
        target: clTarget,
        flavor: _loc("PF1.NegativeLevels"),
        builtIn: true,
      }),
    );

    // Set auto spell level calculation offset
    if (this.autoSlots && this.cl.offsetFormula) {
      const ch = new pf1.models.components.MetaChange({
        formula: this.cl.offsetFormula,
        target: clTarget,
        flavor: _loc("PF1.AutoSpellClassLevelOffset.Formula"),
        builtIn: true,
      });
      ch.setAliases(aliases);
      ch.constraints = {
        min: 0,
        max: 20, // TODO: Epic levels
      };
      changes.push(ch);
    }

    // CONCENTRATION
    const concentrationTarget = `concentration.book.${this.id}`;
    changes.push(
      new pf1.models.components.MetaChange({
        target: concentrationTarget,
        formula: `@spells.${this.id}.cl.total`,
        flavor: _loc("PF1.CasterLevel.Label"),
        builtIn: true,
      }),
    );

    if (this.ability) {
      changes.push(
        new pf1.models.components.MetaChange({
          target: concentrationTarget,
          formula: `@abilities.${this.ability}.mod`,
          flavor: _loc("PF1.SpellCasting.Ability"),
          builtIn: true,
        }),
      );
    }

    if (this.concentrationFormula) {
      const ch = new pf1.models.components.MetaChange({
        target: concentrationTarget,
        formula: this.concentrationFormula,
        flavor: _loc("PF1.ByBonus"),
        builtIn: true,
      });
      ch.setAliases(aliases);
      changes.push(ch);
    }
  }

  /**
   * Finalize data
   *
   * Run after everything else in character is done.
   *
   * @internal
   * @param {object} [rollData] Roll data instance
   * @returns {void}
   */
  finalizeData(rollData) {
    const actor = this.parent.parent; // traverse to type model and to actor

    const { isSpontaneous, isPrepared } = this;

    rollData ??= actor.getRollData({ refresh: true });

    // Ensure class info is available
    if (this.class === "_hd") rollData.class = { level: rollData.attributes.hd?.total };
    else rollData.class = rollData.classes?.[this.class];
    rollData.cl = this.cl.total;

    const ability = actor.system.abilities[this.ability] ?? { total: 10, mod: 0 };

    // Add spell slots based on ability bonus slot formula

    const spellSlotAbilityScoreBonus = RollPF.safeRollSync(this.spellSlotAbilityBonusFormula || "0", rollData).total,
      spellSlotAbilityScore = ability.total + spellSlotAbilityScoreBonus,
      spellSlotAbilityMod = pf1.utils.getAbilityModifier(spellSlotAbilityScore);

    rollData.ablMod = ability.total;

    // Set CL
    let clTotal = this.cl.total;

    // HACK: Apply Wound Threshold outside of normal WT workflow since spellbook is handled outside of normal workflow
    // TODO: Move this to change handling
    const penalty = actor.system.attributes?.woundThresholds?.penalty || 0;
    if (clTotal > 0 && penalty !== 0) {
      // BUG: If CL target affects more than .cl.total this fails to do so
      // In case CL target of WT has been disabled by users
      if (pf1.config.woundThresholdChangeTargets.includes("cl")) {
        const newCL = Math.max(1, clTotal - penalty);
        this.cl.woundPenalty = clTotal - newCL; // Keep record of how much WT actually reduced this
        clTotal = newCL;
      }
    }

    this.cl.total = clTotal;

    if (this.autoSlots) {
      this._finalizeAutoSlots(spellSlotAbilityMod, rollData);
    }
    // Manual slots
    else {
      this._finalizeManualSlots(spellSlotAbilityMod, rollData);
    }

    // Calculate used and available slots

    // Get only spells for this spellbook that are prepared. At-will spells have no impact.
    const spells = this.items.filter((spell) => spell.system.atWill !== true && spell.system.preparation.max > 0);

    for (let spellLevel = 0; spellLevel < 10; spellLevel++) {
      const levelData = this.levels[spellLevel];
      if (levelData?.invalid !== false) continue;

      // Skip on the rest if this spell level is invalid
      if (Number.isNaN(levelData.max)) continue;

      if (spellLevel === 0) levelData.domain.max = 0;

      // Count used slots
      /** @type {pf1.documents.ItemPF<pf1.models.item.SpellModel>[]} */
      const levelSpells = spells.filter((spell) => spell.system.level === spellLevel);

      for (const spell of levelSpells) {
        const cost = spell.system.slotCost;
        const used = cost * spell.system.preparation.max;

        levelData.known.used += 1;

        if (spell.system.domain)
          levelData.domain.used += used;
        else
          levelData.slots.used += used;
      }

      // True prepared reduce casts by prepared slots, arcanist and sorcerer for example do not
      if (!isSpontaneous) levelData.value = levelData.slots.used + levelData.domain.used;

      if (isPrepared) levelData.preparation.used = levelData.slots.used;
    }

    // Spell points
    if (this.spellPoints.useSystem && this.spellPoints.maxFormula?.length) {
      this.spellPoints.max = RollPF.safeRollSync(this.spellPoints.maxFormula, rollData).total;
    }
    else {
      this.spellPoints.max = 0;
    }
  }

  _finalizeAutoSlots(spellSlotAbilityMod, rollData) {
    const classLevel = this.cl.class;

    // Prepared per day table (also known spells overall)
    // Prepared spells and known spells for each spell level
    /** @type {number[]} */
    const preparedForLevels
      = pf1.config.casterProgression.spellsPreparedPerDay[this.mode]?.[this.casterType]?.[classLevel - 1];
    if (!preparedForLevels) {
      this.invalid = true; // TODO: Surface this to user
      return;
    }

    // Casts per day for each spell level
    /** @type {number[]} */
    const castsForLevels = pf1.config.casterProgression.castsPerDay[this.mode]?.[this.casterType]?.[classLevel - 1];
    if (!castsForLevels) {
      this.invalid = true; // TODO: Surface this to user
      return;
    }

    const { isSpontaneous, isPrepared, domainSlotValue: domainSlots } = this;

    const castsModAllLevels = this.castPerDayAllOffsetFormula?.length
      ? RollPF.safeRollSync(this.castPerDayAllOffsetFormula, rollData).total
      : 0;
    this.castPerDayAllOffset = castsModAllLevels;

    const prepModAllLevels = this.preparedAllOffsetFormula?.length
      ? RollPF.safeRollSync(this.preparedAllOffsetFormula, rollData).total
      : 0;
    this.preparedAllOffset = prepModAllLevels;

    for (const [levelKey, levelData] of Object.entries(this.levels)) {
      if (levelData.invalid) continue;

      const level = parseInt(levelKey);
      rollData.sl = level;

      if (this.abilityScoreBonusSlots)
        levelData.slots.ability = this.constructor.getAbilitySlotMod(spellSlotAbilityMod, level);
      else
        levelData.slots.ability = null;

      // Casts
      let castsPerDay = castsForLevels[level] ?? NaN;
      if (level === 0 && !this.hasCantrips) castsPerDay = NaN;
      levelData.slots.base = castsPerDay + (levelData.slots.ability || 0);
      levelData.casts.base = castsPerDay;
      levelData.casts.max = castsPerDay;

      // Infinite casts, not much else to it
      if (castsPerDay === Infinity) {
        // Nothing to do here
      }
      // Casts
      else if (Number.isFinite(castsPerDay)) {
        const castsOffset = levelData.castPerDayOffsetFormula?.length
          ? RollPF.safeRollSync(levelData.castPerDayOffsetFormula, rollData).total
          : 0;

        levelData.offset = castsOffset;

        levelData.casts.max += (levelData.slots.ability || 0) + castsModAllLevels + castsOffset;
        if (isPrepared) levelData.casts.max += domainSlots; // Prepared and Hybrid get domains as extra casts
      }
      // All other cases
      else {
        levelData.casts.max = NaN;
      }

      // Preparation
      const preparedForLevel = preparedForLevels[level];
      levelData.preparation.base = preparedForLevel;
      levelData.preparation.max = preparedForLevel;

      if (Number.isFinite(preparedForLevel)) {
        const prepOffset = levelData.preparedOffsetFormula?.length
          ? RollPF.safeRollSync(levelData.preparedOffsetFormula, rollData).total
          : 0;

        levelData.preparation.max += prepOffset + prepModAllLevels;

        // Add domain slot prep
        levelData.preparation.domain = level > 0 ? domainSlots : 0;

        // Add bonus slot from ability score, only pure prepared get this
        if (!isSpontaneous) {
          levelData.preparation.max += levelData.slots.ability || 0;
          if (level > 0) levelData.max += domainSlots;
        }

        levelData.known.max = isPrepared ? Infinity : levelData.preparation.max;

        if (isSpontaneous && level > 0)
          levelData.known.domain = domainSlots;
        else
          levelData.known.domain = 0;
      }

      if (isPrepared)
        levelData.max = levelData.preparation.max;
      else
        levelData.max = levelData.casts.max;

      levelData.slots.max = levelData.max;
      levelData.slots.total = levelData.max;

      // NaN everything if level is invalid
      if (Number.isNaN(levelData.max)) {
        levelData.preparation.max = NaN;
        levelData.domain.max = NaN;
        levelData.known.max = NaN;
        levelData.slots.max = NaN;
        levelData.slots.total = NaN;
      }
    }
  }

  _finalizeManualSlots(spellSlotAbilityMod, rollData) {
    const { isSpontaneous, domainSlotValue: domainSlots } = this;

    for (let level = this.hasCantrips ? 0 : 1; level < 10; level++) {
      /** @type {SpellLevelInfo} */
      const levelData = this.levels[level];
      if (!levelData?.valid) continue;

      const maxSlots = levelData.base ?? null;
      levelData.slots.base = maxSlots;
      levelData.max = maxSlots;

      levelData.preparation.domain = levelData.domain.max;

      if (isSpontaneous)
        levelData.casts.base = maxSlots;
      else
        levelData.preparation.base = maxSlots;

      if (this.abilityScoreBonusSlots && Number.isFinite(maxSlots)) {
        levelData.slots.ability = this.constructor.getAbilitySlotMod(spellSlotAbilityMod, level);
        levelData.max += levelData.slots.ability;
        levelData.slots.base += levelData.slots.ability;
      }
      else {
        levelData.slots.ability = null;
      }

      // Max prep
      // TODO: Deny access to higher levels by some logic
      levelData.preparation.max = levelData.max;

      // Reset value to max if it's not specific number
      if (!Number.isFinite(levelData.value)) {
        levelData.value = levelData.max;
      }

      levelData.slots.max = levelData.max;
      levelData.slots.total = levelData.max;
      if (level > 0) levelData.slots.total += domainSlots;

      levelData.casts.max = levelData.max;

      // Update unused
      levelData.casts.unused = levelData.value;
    }
  }

  #RANGES;
  /** @type {SpellRanges} */
  get range() {
    this.#RANGES ??= new SpellRanges(this.cl.total);
    return this.#RANGES;
  }

  /**
   * Determine problems with a spell level
   *
   * @experimental
   * @internal
   * @param {number} level
   * @returns {object | void}
   */
  _getIssues(level) {
    const levelData = this.levels[level];
    if (!levelData) return;

    const actor = this.parent.parent; // traverse to type model and to actor

    const ability = actor?.system.abilities[this.ability] ?? { total: 10, mod: 0 };
    const maxLevelByAblScore = ability.total - 10;

    const { slots, domain, known } = levelData;
    const knownUnused = Number.isFinite(known.max) ? (known.max - known.used) : 0;

    const result = {
      any: false,
      // Insufficient level
      lowLevel: !Number.isFinite(levelData.preparation.max),
      // Insufficient ability score for the level
      ability: {
        insufficient: maxLevelByAblScore < level && this.noAbilityLimit !== true,
        key: this.ability,
        label: pf1.config.abilitiesShort[this.ability],
        total: ability.total,
      },
      known: {
        missing: Math.max(0, knownUnused),
        excess: Math.max(0, -knownUnused),
        mismatch: knownUnused,
        get invalid() {
          return this.missing !== 0 || this.excess !== 0;
        },
      },
      slots: {
        missing: Math.max(0, slots.remaining),
        excess: Math.max(0, -slots.remaining),
        mismatch: slots.remaining,
        get invalid() {
          return this.missing !== 0 || this.excess !== 0;
        },
      },
      domain: {
        missing: Math.max(0, domain.remaining),
        excess: Math.max(0, -domain.remaining),
        mismatch: domain.remaining,
        get invalid() {
          return this.missing !== 0 || this.excess !== 0;
        },
      },
      displaySlots: true,
    };

    // Disable slot info if too low level or insufficient ability score to cast
    if (result.lowLevel || result.ability.insufficient) result.displaySlots = false;

    result.any
      = result.lowLevel
        || result.ability.insufficient
        || result.known.invalid
        || result.slots.invalid
        || result.domain.invalid;

    return result;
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
    return this.spellPoints.useSystem === true;
  }

  /** @type {boolean} */
  get isSemiSpontaneous() {
    return this.isSpontaneous || this.usesSpellpoints;
  }

  /**
   * Return spell slot modifier from ability score modifier.
   *
   * @example
   * ```js
   * pf1.models.actor.components.SpellbookModel.getAbilitySlotMod(2, 1); // => 1
   * pf1.models.actor.components.SpellbookModel.getAbilitySlotMod(6, 1); // => 2
   * pf1.models.actor.components.SpellbookModel.getAbilitySlotMod(6, 7); // => 0
   * ```
   *
   * @param {number} mod - The associated ability modifier.
   * @param {number} level - Spell level.
   * @returns {number} Amount of spell levels to increase.
   */
  static getAbilitySlotMod(mod, level) {
    if (level === 0) return 0;
    if (mod <= 0) return 0;
    return Math.max(0, Math.ceil((mod + 1 - level) / 4));
  }

  /**
   * Label
   *
   * @type {string}
   */
  get label() {
    // Use custom name if present
    if (this.name) return this.name;

    // Get name from class if selected
    if (this.class) {
      if (this.class === "_hd") return _loc("PF1.Spellbooks.spelllike");

      const actor = this.parent.parent; // traverse to type model and to actor

      // Get class name
      const className = actor.classes[this.class]?.name;
      if (className) return className;
    }

    // Fallback
    const i18nKey = `PF1.Spellbooks.${this.id}`;
    if (game.i18n.has(i18nKey)) return _loc(i18nKey);
    else return _loc("PF1.Undefined");
  }

  /**
   * Retrieve associated spell items
   *
   * @type {pf1.documents.ItemPF<pf1.models.item.SpellModel>[]}
   */
  get items() {
    const bookId = this.id;
    return this.parent.parent.itemTypes.spell.filter((s) => s.system.spellbook === bookId) ?? [];
  }

  /**
   * Can cantrips be cast unlimited number of times?
   *
   * @type {boolean}
   */
  get unlimitedCantrips() {
    return this.limitedCantrips !== true;
  }

  get inUse() {
    foundry.utils.logCompatibilityWarning("Spellbook#inUse is deprecated with no replacement.", {
      since: "PF1 vNEXT",
      until: "PF1 vNEXT+1",
    });
    return true;
  }

  /**
   * Diagnostics
   *
   * @todo i18n support
   */
  getIssues() {
    const issues = [];

    const classLevel = this.cl.class;

    const castsForMode = pf1.config.casterProgression.castsPerDay[this.mode];
    const castsForProgression = castsForMode?.[this.casterType];
    const castsForLevel = castsForProgression?.[classLevel - 1];
    if (!castsForMode) {
      issues.push({ subject: "casts.mode", text: `Invalid caster mode: ${this.mode}` });
    }
    else if (!castsForProgression) {
      issues.push({ subject: "casts.progression", text: `Invalid caster progression: ${this.casterType}` });
    }
    else if (!castsForLevel) {
      issues.push({ subject: "casts.level", text: `Invalid class level: ${classLevel}` });
    }

    const prepForMode = pf1.config.casterProgression.spellsPreparedPerDay[this.mode];
    const prepForProgression = prepForMode?.[this.casterType];
    const prepforLevel = prepForProgression?.[classLevel - 1];
    if (!prepForMode) {
      issues.push({ subject: "preparation.mode", text: `Invalid caster mode: ${this.mode}` });
    }
    else if (!prepForProgression) {
      issues.push({ subject: "preparation.progression", text: `Invalid caster progression: ${this.casterType}` });
    }
    else if (!prepforLevel) {
      issues.push({ subject: "preparation.level", text: `Invalid class level: ${classLevel}` });
    }
  }
}
