import { PreparedModel } from "@models/abstract/prepared-model.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { RollPF } from "@dice/roll.mjs";
import { Spellbook, SpellRanges, SpellbookSlots } from "@actor/utils/spellbook.mjs";

/**
 * Spellbook Model
 */
export class SpellbookModel extends CompactingMixin(PreparedModel) {
  spontaneous = false;
  prepared = false;
  pure = false;
  hybrid = false;

  /**
   * @override
   * @hidden
   */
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
        { ...optional }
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
        }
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

    return super.migrateData(source);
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
   * @deprecated
   * @category Deprecated
   * @type {boolean}
   */
  get autoSpellLevelCalculation() {
    foundry.utils.logCompatibilityWarning(
      "Spellbook#autoSpellLevelCalculation is deprecated in favor of Spellbook#autoSlots",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    return this.autoSlots;
  }

  /**
   * @deprecated
   * @category Deprecated
   * @type {number}
   */
  get autoSpellLevels() {
    foundry.utils.logCompatibilityWarning(
      "Spellbook#autoSpellLevels is deprecated in favor of Spellbook#abilityScoreBonusSlots",
      {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      }
    );

    return this.abilityScoreBonusSlots;
  }

  /**
   * @deprecated
   * @category Deprecated
   * @type {object}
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
   * @deprecated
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

  #spontaneous = false;
  #prepared = false;

  prepareData() {
    this.concentration ??= {};
    this.concentration.total = 0;
    this.domainSlotValue ??= 0;

    this.noAbilityLimit ??= false;

    this.limitedCantrips ??= false;

    this.cl ??= {};
    this.cl.total = 0;
    this.cl.bonus = 0;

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
          }
        );
        return this.offsetFormula;
      },
      enumerable: false,
    });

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

    // Prepare level data
    const castingPeak = castsPerDayTables.at(-1);
    this.minSpellLevel = this.hasCantrips ? 0 : 1;
    this.maxSpellLevel = castingPeak.length - 1;
    for (const level of castingPeak.keys()) {
      this.levels[level] ??= {};
      const levelData = this.levels[level];

      // Mark levels outside of expected range as invalid
      levelData.invalid = level < this.minSpellLevel || level > this.maxSpellLevel;
      levelData.valid = !levelData.invalid;

      levelData.value ??= 0;
      levelData.base ??= 0;
      levelData.casts = { unused: 0, max: NaN };
      levelData.known = { unused: 0, max: NaN };
      levelData.preparation = { unused: 0, max: NaN, domain: 0 };
      levelData.domain = { unused: 0, max: this.domainSlotValue };
      levelData.slots = { used: 0, max: NaN }; // Unused?
    }

    // Mark any levels not caught by above as invalid
    for (const levelData of Object.values(this.levels)) {
      levelData.valid ??= false;
      levelData.invalid = !levelData.valid;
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
          new pf1.models.components.Change({
            target: clTarget,
            formula: "@attributes.hd.total",
            flavor: game.i18n.localize("PF1.HitDie.one"),
          })
        );
      }
      // Add class levels
      else {
        changes.push(
          new pf1.models.components.Change({
            target: clTarget,
            formula: `@classes.${this.class}.unlevel`,
            flavor: actor.classes[this.class]?.name,
          })
        );
      }
    }

    // Add from bonus formula
    if (this.cl.formula) {
      const ch = new pf1.models.components.Change({
        target: clTarget,
        formula: this.cl.formula,
        flavor: game.i18n.localize("PF1.CasterLevel.Bonus"),
      });
      ch.setAliases(aliases);
      changes.push(ch);
    }

    changes.push(
      new pf1.models.components.Change({
        formula: "-@attributes.energyDrain",
        target: clTarget,
        flavor: game.i18n.localize("PF1.NegativeLevels"),
        builtIn: true,
      })
    );

    // Set auto spell level calculation offset
    if (this.autoSlots && this.cl.offsetFormula) {
      const ch = new pf1.models.components.Change({
        formula: this.cl.offsetFormula,
        target: clTarget,
        flavor: game.i18n.localize("PF1.AutoSpellClassLevelOffset.Formula"),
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
    const concnTarget = `concn.${this.id}`;
    changes.push(
      new pf1.models.components.Change({
        target: concnTarget,
        formula: `@spells.${this.id}.cl.total`,
        flavor: game.i18n.localize("PF1.CasterLevel.Label"),
        builtIn: true,
      })
    );

    if (this.ability) {
      changes.push(
        new pf1.models.components.Change({
          target: concnTarget,
          formula: `@abilities.${this.ability}.mod`,
          flavor: game.i18n.localize("PF1.SpellCasting.Ability"),
          builtIn: true,
        })
      );
    }

    if (this.concentrationFormula) {
      const ch = new pf1.models.components.Change({
        target: concnTarget,
        formula: this.concentrationFormula,
        flavor: game.i18n.localize("PF1.ByBonus"),
        builtIn: true,
      });
      ch.setAliases(aliases);
      changes.push(ch);
    }
  }

  /**
   * Finalize data
   *
   * @internal
   * @param {object} [rollData] Roll data instance
   * @param {Spellbook} cache Pre-calculated data for re-use from _generateSpellbookCache
   * @returns {void}
   */
  finalizeData(rollData, cache) {
    // Do not process spellbooks that are not in use
    if (!this.inUse) return;

    const actor = this.parent.parent; // traverse to type model and to actor

    const { isSpontaneous, isPrepared, isHybrid, isPure } = this;

    // Init some values
    const domainSlots = this.domainSlotValue || 0;

    const levels = new Map();
    // Prepare base data
    for (const [level, levelData] of Object.entries(this.levels)) {
      levels.set(parseInt(level), levelData);
    }

    // Casts per day table
    /** @type {number[][]} */
    let castsPerDayTables = pf1.config.casterProgression.castsPerDay[this.mode] ?? {};

    castsPerDayTables = castsPerDayTables[this.casterType];

    // Prepared spells and known spells table
    /** @type {number[][]} */
    const preparedForLevelTables = pf1.config.casterProgression.spellsPreparedPerDay[this.mode]?.[this.casterType];

    rollData ??= actor.getRollData({ refresh: true });
    cache ??= this._generateSpellbookCache();

    // Ensure class info is available
    if (this.class === "_hd") rollData.class = { level: rollData.attributes.hd?.total };
    else rollData.class = rollData.classes?.[this.class];
    rollData.cl = this.cl?.total;

    /** @type {Spellbook} */
    const bookInfo = cache.books[this.id];

    /** @type {AbilityScoreData} */
    const spellbookAbility = actor.system.abilities?.[this.ability];

    // Add spell slots based on ability bonus slot formula
    const spellSlotAbilityScoreBonus = RollPF.safeRollSync(this.spellSlotAbilityBonusFormula || "0", rollData).total,
      spellSlotAbilityScore = (spellbookAbility?.total ?? 10) + spellSlotAbilityScoreBonus,
      spellSlotAbilityMod = pf1.utils.getAbilityModifier(spellSlotAbilityScore);

    // Set CL
    let clTotal = this.cl.total;

    let classLevelTotal = 0;

    // Add HD
    if (this.class === "_hd") {
      const hd = actor.system.attributes?.hd?.total ?? 0;
      classLevelTotal += hd;
    }
    // Add class levels
    else if (this.class && rollData.class) {
      const value = rollData.class?.unlevel || 0;
      classLevelTotal += value;
    }

    // Set auto spell level calculation offset
    if (this.autoSlots) {
      const clOffsetFormula = this.cl.offsetFormula || "0";
      const clOffsetBonus = RollPF.safeRollSync(clOffsetFormula, rollData).total ?? 0;
      const autoTotal = Math.clamp(classLevelTotal + clOffsetBonus, 1, 20); // TODO: Epic levels
      this.cl.classOffset = clOffsetBonus;
      this.cl.class = autoTotal;
    } else {
      this.cl.class = classLevelTotal;
    }

    // @deprecated
    Object.defineProperties(this.cl, {
      autoSpellLevelTotal: {
        get() {
          foundry.utils.logCompatibilityWarning(
            "SpellBookModel.cl.autoSpellLevelTotal is deprecated in favor of SpellBook.cl.class",
            {
              since: "PF1 vNEXT",
              until: "PF1 vNEXT+1",
            }
          );
          return this.classLevel;
        },
        configurable: true,
        enumerable: false,
      },
    });

    // HACK: Apply Wound Threshold outside of normal WT workflow since spellbook is handled outside of normal workflow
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

    clTotal += this.cl.bonus ?? 0; // @deprecated
    this.cl.total = clTotal;

    /**
     * Get ability bonus slots for level
     *
     * @param {number} level
     * @returns {number} - Bonus slots, always zero for level 0
     */
    const getAbilityBonus = (level) => this.constructor.getAbilitySlotMod(spellSlotAbilityMod, level);

    // Spell slots
    const useAuto = this.autoSlots;

    // Turn off spell points with auto slots
    if (useAuto) this.spellPoints.useSystem = false;
    // Turn off bonus slots from ability score without auto slots
    else this.abilityScoreBonusSlots = false;

    // Invalid caster type
    if (!castsPerDayTables) {
      return void console.error(`Actor ${this.name} [${this.uuid}] has invalid caster type in spellbook "${this.id}"`);
    }

    // Determine class level
    let classLevel = this.cl.class;
    if (useAuto) classLevel = Math.clamp(classLevel, 1, 20);
    // Protect against invalid class level bricking actors
    if (!Number.isSafeInteger(classLevel)) {
      const msg = `Actor ${this.uuid} has invalid caster class level.`;
      console.error(msg, classLevel);
      ui.notifications?.error(msg, { console: false });
      classLevel = Math.floor(classLevel);
    }

    // Casts per day table
    const castsForLevels = castsPerDayTables[classLevel - 1];
    // Prepared per day table (also known spells overall)
    const preparedForLevels = preparedForLevelTables[classLevel - 1];

    rollData.ablMod = spellSlotAbilityMod;

    if (useAuto) {
      rollData.ablMod = spellSlotAbilityMod;

      const castsModAllLevelsFormula = this.castPerDayAllOffsetFormula || "0";
      const castsModAllLevels =
        // biome-ignore lint/suspicious/noDoubleEquals: intentionally matching "0" and ""
        castsModAllLevelsFormula == 0 ? 0 : RollPF.safeRollSync(castsModAllLevelsFormula, rollData).total;
      const prepModAllLevelsFormula = this.preparedAllOffsetFormula || "0";
      const prepModAllLevels =
        // biome-ignore lint/suspicious/noDoubleEquals: intentionally matching "0" and ""
        prepModAllLevelsFormula == 0 ? 0 : RollPF.safeRollSync(prepModAllLevelsFormula, rollData).total;

      for (const [spellLevel, levelData] of levels.entries()) {
        if (!levelData?.valid) continue;

        rollData.sl = spellLevel;

        const castsOffsetFormula = levelData.castPerDayOffsetFormula || "0";
        // biome-ignore lint/suspicious/noDoubleEquals: intentionally matching "0" and ""
        const castsOffset = castsOffsetFormula == 0 ? 0 : RollPF.safeRollSync(castsOffsetFormula, rollData).total;
        const prepOffsetFormula = levelData.preparedOffsetFormula || "0";
        // biome-ignore lint/suspicious/noDoubleEquals: intentionally matching "0" and ""
        const prepOffset = prepOffsetFormula == 0 ? 0 : RollPF.safeRollSync(prepOffsetFormula, rollData).total;

        const abilityBonusSlots = getAbilityBonus(spellLevel);

        // Casts
        let castsPerDay = castsForLevels[spellLevel];
        // Dealing with cantrips with cantrips not enabled
        if (!this.hasCantrips && spellLevel === 0) castsPerDay = NaN;
        levelData.base = castsPerDay || 0;

        const preparedForLevel = preparedForLevels[spellLevel];

        // Infinite casts, not much else to it
        if (castsPerDay === Infinity) {
          levelData.max = Infinity;
        }
        // Casts
        else if (Number.isFinite(castsPerDay)) {
          let maxSlots = castsPerDay + abilityBonusSlots + castsModAllLevels + castsOffset;
          if (isPrepared) maxSlots += domainSlots; // Prepared and Hybrid get domains as extra casts
          levelData.max = maxSlots;
        }
        // All other cases
        else {
          levelData.max = NaN;
        }

        levelData.casts.max = levelData.max;

        // Preparation
        if (Number.isFinite(preparedForLevel)) {
          let prep = preparedForLevel + prepOffset + prepModAllLevels;

          // Add domain slot prep
          levelData.preparation.domain = spellLevel > 0 ? domainSlots : 0;

          // Add bonus slot from ability score, only pure prepared get this
          if (!isSpontaneous) {
            prep += abilityBonusSlots;
            levelData.max = prep; // Full prepared tracks prepared spells rather than casts
            if (spellLevel > 0) levelData.max += domainSlots;
          }

          levelData.preparation.max = prep;
          levelData.known.max = isPrepared ? Infinity : prep;
          if (isSpontaneous && spellLevel > 0) {
            levelData.known.domain = domainSlots;
          } else {
            levelData.known.domain = 0;
          }
        }

        // Set spells remaining to match max if it's not a number
        if (!Number.isFinite(levelData.value)) levelData.value = levelData.max;

        // NaN everything if level is invalid
        if (Number.isNaN(levelData.max)) {
          levelData.preparation.max = NaN;
          levelData.domain.max = NaN;
          levelData.known.max = NaN;
        }
      }
    }
    // Manual slots
    else {
      for (let level = this.hasCantrips ? 0 : 1; level < 10; level++) {
        const levelData = levels.get(level);
        if (!levelData?.valid) continue;

        let base = levelData.base;
        if (Number.isNaN(base) || base === null) {
          levelData.base = null;
          levelData.max = 0;
        } else if (this.abilityScoreBonusSlots && base >= 0) {
          base += getAbilityBonus(level);
          levelData.max = base;
        } else {
          levelData.max = base || 0;
        }

        // TODO: Add option for automatic ability boosting

        if (!Number.isFinite(levelData.value)) {
          levelData.value = levelData.max;
        }
      }
    }

    const maxLevelByAblScore = (spellbookAbility?.total ?? 0) - 10;

    // Calculate base slots
    /** @type {Record<number, SpellbookSlots>} */
    const slots = {};

    for (let spellLevel = 0; spellLevel < 10; spellLevel++) {
      const levelData = levels.get(spellLevel);
      if (!levelData?.valid) continue;

      levelData.value ||= 0; // HACK: Set spontaneous remaining casts to something sane. This shouldn't be necessary

      // Insufficient ability score for the level
      if (maxLevelByAblScore < spellLevel && this.noAbilityLimit !== true) {
        levelData.hasIssues = true;
        levelData.lowAbilityScore = true;
      }

      // Skip on the rest if this spell level is invalid
      if (Number.isNaN(levelData.max)) continue;

      // Base slots
      const max = useAuto ? (isSpontaneous ? levelData.casts.max : levelData.preparation.max) : levelData.max || 0;
      slots[spellLevel] = new SpellbookSlots({
        level: spellLevel,
        max,
        domain: this.domainSlotValue,
      });

      // Slot usage
      /** @type {pf1.documents.item.ItemPF<pf1.models.item.SpellModel>[]} */
      const levelSpells = bookInfo.level[spellLevel]?.spells ?? [];
      const lvlSlots = slots[spellLevel];

      // Occupied slots
      for (const spell of levelSpells) {
        /** @type {number} */
        let prepared;
        if (isSpontaneous) prepared = spell.system.preparation?.value || 0;
        else prepared = spell.system.preparation?.max || 0;
        if (!prepared) continue;

        const slotCost = spell.system.slotCost;
        const slots = slotCost * prepared;

        if (spell.system.domain) {
          lvlSlots.domain -= slots;
        } else {
          lvlSlots.used += slots;
        }

        lvlSlots.value -= slots;
      }

      // True prepared reduce casts by prepared slots, arcanist and sorcerer for example do not
      if (!isSpontaneous) levelData.value = lvlSlots.value;

      // Add slot statistics
      if (useAuto) {
        levelData.slots.max = isSpontaneous ? levelData.casts.max : levelData.preparation.max;
        if (isHybrid) levelData.slots.max -= levelData.domain.max;
      } else {
        levelData.slots.max = levelData.max;
      }

      levelData.slots.used = lvlSlots.used;
      if (isPrepared) levelData.preparation.used = levelData.slots.used;
      levelData.slots.remaining = levelData.slots.max - levelData.slots.used;
      levelData.slots.excess = Math.max(0, -levelData.slots.remaining);
      levelData.domain.remaining = lvlSlots.domain;
      levelData.domain.used = 0;
      levelData.domain.excess = Math.max(0, -levelData.domain.remaining);
      levelData.mismatchSlots = -(
        levelData.slots.excess +
        levelData.domain.excess -
        Math.max(0, levelData.slots.remaining)
      );

      if (levelData.mismatchSlots === 0) levelData.mismatchSlots = levelData.slots.remaining;

      // Without auto or with any form of spontaneous, slots are impossible to calculate
      if (useAuto || !isSpontaneous) {
        levelData.invalidSlots = levelData.mismatchSlots !== 0 || levelData.slots.remaining !== 0;
      }

      // Finalize
      let remaining;
      // True prepared (not hybrid either)
      if (isPrepared && isPure) {
        remaining = levelData.value;
      }
      // Spontaneous
      else {
        // Spontaneous and Hybrid
        // if not prepared then base off of casts per day
        const available = useAuto ? levelData.preparation.max : levelData.max;

        if (Number.isNaN(available)) {
          levelData.hasIssues = true;
          levelData.lowLevel = true;
        }

        // Reset used, just in case
        lvlSlots.used = 0;
        levelData.domain.used = 0;
        let domainRemaining = levelData.domain.max;

        // Count spell slots used
        for (const spell of bookInfo.level[spellLevel]?.spells ?? []) {
          const { preparation, atWill, domain } = spell.system;
          if (atWill) continue;
          if (preparation?.value <= 0) continue;

          const slotCost = spell.system.slotCost;
          if (domain && domainRemaining > 0) domainRemaining -= slotCost;
          else lvlSlots.used += slotCost;
        }

        levelData.domain.used = levelData.domain.max - domainRemaining;
        remaining = available - lvlSlots.used;
      }

      levelData.remaining = remaining;

      // No more processing needed
      // Detect domain slot problems
      const domainSlotsRemaining = spellLevel > 0 ? lvlSlots.domain : 0;
      if (remaining === 0 && domainSlotsRemaining <= 0) continue;
      levelData.hasIssues = true;

      // Only pure spontaneous tracks known, hybrid calculates prepared through this
      if (isSpontaneous) {
        levelData.known.used = lvlSlots.used;
        // Pure
        if (isPrepared) {
          if (useAuto) levelData.mismatchSlots = remaining;
        }
        // Hybrid
        else {
          const known = levelData.known.max - levelData.known.used;
          levelData.known.unused = Math.max(0, known);
          levelData.known.excess = -Math.min(0, known);
          if (useAuto) {
            levelData.mismatchKnown = known;
            levelData.invalidKnown = levelData.known.unused !== 0 || levelData.known.excess !== 0;
          }
        }
      }

      // TODO: Figure out why NaN leaks here
      if (isPrepared && Number.isFinite(levelData.preparation.max)) {
        const maxSlots = levelData.preparation.max + levelData.preparation.domain;
        levelData.preparation.unused = Math.max(0, maxSlots - levelData.preparation.used);
      }

      // With auto slots disabled and any kind of spontaneous, we know nothing
      if (!useAuto && isSpontaneous) {
        levelData.mismatchKnown = 0;
        levelData.mismatchSlots = 0;
        levelData.domain.remaining = 0;
        levelData.slots.remaining = 0;
      }
    }

    // Spell points
    const usesSpellPoints = this.spellPoints.useSystem === true;
    if (usesSpellPoints) {
      const formula = this.spellPoints.maxFormula || "0";
      rollData.ablMod = spellSlotAbilityMod;

      const roll = RollPF.safeRollSync(formula, rollData);
      this.spellPoints.max = roll.total;
    } else {
      this.spellPoints.max = 0;
    }

    // Set spellbook ranges
    this.range = new SpellRanges(this.cl.total);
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
      if (this.class === "_hd") return game.i18n.localize("PF1.Spellbooks.spelllike");

      /** @type {ActorPF} */
      const actor = this.parent.parent; // traverse to type model and to actor

      // Get class name
      const className = actor.classes[this.class]?.name;
      if (className) return className;
    }

    // Fallback
    const i18nKey = `PF1.Spellbooks.${this.id}`;
    if (game.i18n.has(i18nKey)) return game.i18n.localize(i18nKey);
    else return game.i18n.localize("PF1.Undefined");
  }

  /**
   * Retrieve associated spell items
   *
   * @type {pf1.documents.ItemPF<pf1.models.item.SpellModel>[]}
   */
  get items() {
    const bookId = this.id;
    return this.parent.actor?.itemTypes.spell.filter((s) => s.system.spellbookId === bookId) ?? [];
  }

  /**
   * Can cantrips be cast unlimited number of times?
   *
   * @type {boolean}
   */
  get unlimitedCantrips() {
    return this.limitedCantrips !== true;
  }

  getLabels(labels, options) {
    super.getLabels(labels, options);

    // Spell Level, School, and Components
    labels.level = pf1.config.spellLevels[this.level];
    labels.school = pf1.config.spellSchools[this.school];
    labels.subschool = pf1.utils.i18n.join([...(this.subschool.names ?? [])]);
    labels.components = this.getSpellComponents({ compact: true }).join(" ");
    labels.descriptors = pf1.utils.i18n.join([...(this.descriptors.names ?? [])], "conjunction", false);

    labels.sr = (this.sr === true ? game.i18n.localize("PF1.Yes") : game.i18n.localize("PF1.No")).toLocaleLowerCase();
  }
}
