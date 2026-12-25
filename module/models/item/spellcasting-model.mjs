import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { FormulaField } from "@datafields/formula-field.mjs";
import { SpellLevelModel } from "./part/spell-level-model.mjs";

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

/**
 * Spellcasting item data model
 *
 * @since PF1 v12
 */
export class SpellcastingModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  static metadata = Object.freeze({
    type: "spellcasting",
    label: "CONFIG.Item.typeLabels.spellcasting",
  });

  minSpellLevel = this.minSpellLevel ?? 0;
  maxSpellLevel = this.maxSpellLevel ?? 9;

  #spontaneous = false;
  #prepared = false;
  // #progression = null;

  static defineSchema() {
    const fields = foundry.data.fields;
    const optional = { required: false, initial: undefined };

    return {
      identifier: new fields.StringField({ blank: false, required: true, nullable: false }),
      class: new fields.StringField({ nullable: false, required: false, blank: true, label: "PF1.AssociatedClass" }),
      classOffset: new FormulaField({
        label: "PF1.Spellcasting.Config.ClassLevelOffset.Label",
      }),
      kind: new fields.StringField({ initial: "arcane", choices: () => pf1.config.spellcasting.kind, label: "PF1.Spellcasting.Kind.Label" }),
      type: new fields.StringField({
        required: true,
        initial: "spontaneous",
        blank: false,
        label: "PF1.Type",
        choices: () => pf1.config.spellcasting.type,
      }),
      scale: new fields.StringField({
        initial: "high",
        blank: false,
        label: "PF1.Spellcasting.Config.Scale.Label",
        hint: "PF1.Spellcasting.Config.Scale.Hint",
        choices: () =>
          Object.fromEntries(Object.entries(pf1.config.spellcasting.scale).map(([key, { label }]) => [key, label])),
      }),
      // maxLevel: new fields.NumberField({ integer: true, min: 0, initial: 9 }),
      cantrips: new fields.SchemaField({
        enabled: new fields.BooleanField({ initial: true, required: false, label: "PF1.Spellcasting.Config.Cantrips" }),
        limited: new fields.BooleanField({ required: false, initial: undefined, label: "PF1.Spellcasting.Config.LimitedCantrips.Label", hint: "PF1.Spellcasting.Config.LimitedCantrips.Hint" }),
      }),
      ability: new fields.StringField({
        initial: () => "int" in pf1.config.abilities ? "int" : Object.keys(pf1.config.abilities)[0],
        blank: true,
        nullable: false,
        label: "PF1.AbilityScore.Key",
        choices: () => pf1.config.abilities,
      }),
      asf: new fields.SchemaField({
        enabled: new fields.BooleanField({ initial: false, label: "PF1.ASF.Label" }),
        total: new fields.NumberField({ persisted: false, initial: 0, integer: true }),
      }),
      cl: new fields.SchemaField({
        formula: new FormulaField({
          label: "PF1.CasterLevel.Offset",
          hint: "PF1.Spellcasting.Config.CLOffsetHint",
        }),
        class: new fields.NumberField({ min: 0, integer: true, initial: 0, persisted: false }),
        bonus: new fields.NumberField({ min: 0, integer: true, initial: 0, persisted: false }),
        total: new fields.NumberField({ min: 0, integer: true, initial: 0, persisted: false }),
      }),
      casts: new fields.SchemaField({
        // Casts per day offset for all levels
        formula: new FormulaField(),
      }),
      preparation: new fields.SchemaField({
        // Preparation per day offset for all levels
        formula: new FormulaField(),
      }),
      slots: new fields.SchemaField({
        auto: new fields.BooleanField({ initial: true, label: "PF1.Spellcasting.Config.Auto" }),
        ability: new fields.SchemaField({
          auto: new fields.BooleanField({ initial: true, label: "PF1.Spellcasting.Config.AbilitySlots" }),
          formula: new FormulaField({
            label: "PF1.Spellcasting.Config.AbilityBonus.Label",
            hint: "PF1.Spellcasting.Config.AbilityBonus.Hint",
          }),
        }),
        domain: new fields.SchemaField({
          formula: new fields.NumberField({ initial: 0, integer: true, min: 0, label: "PF1.Spellcasting.Config.DomainSlots.Label", hint: "PF1.Spellcasting.Config.DomainSlots.Hint" }),
        }),
      }),
      concentration: new fields.SchemaField({
        total: new fields.NumberField({ integer: true, initial: 0, persisted: false }),
      }),
      dc: new fields.SchemaField({
        formula: new FormulaField({
          label: "PF1.DC.BaseFormula",
        }),
      }),
      spellPoints: new fields.SchemaField({
        enabled: new fields.BooleanField({ initial: false, label: "PF1.Spellcasting.Config.SpellPoints" }),
        offset: new fields.NumberField({ initial: 0, integer: true }),
        value: new fields.NumberField({ initial: 0, min: 0, integer: true, persisted: false }),
        max: new fields.NumberField({ initial: 0, integer: true, persisted: false }),
        maxFormula: new FormulaField({
          label: "PF1.SpellPoints.Max",
        }),
        restore: new FormulaField({
          label: "PF1.SpellPoints.Restore",
          hint: "PF1.SpellPoints.RestoreHint",
        }),
      }),
      levels: new fields.TypedObjectField(
        new fields.SchemaField({
          value: new fields.NumberField({ integer: true, min: 0, required: false }),
          castsFormula: new pf1.models.fields.FormulaField(),
          preparedFormula: new pf1.models.fields.FormulaField(),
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
      noAbilityLimit: new fields.BooleanField({
        ...optional,
        label: "PF1.Spellcasting.Config.NoAbilityLimit.Label",
        hint: "PF1.Spellcasting.Config.NoAbilityLimit.Hint",
      }),
      restrictions: new fields.SetField(new fields.StringField({ blank: false }), {
        label: "PF1.Spellcasting.Config.RestrictedSchools",
      }),
    };
  }

  /**
   * Generate casting config from old actor spellcasting data
   *
   * @param key
   * @param {object} source - Source data
   * @param {pf1.documents.ActorPF} actor
   */
  static fromActorData(key, source, actor) {
    source = foundry.utils.deepClone(source);

    if (source.psychic && !source.kind) {
      source.kind = "psychic";
    }

    if (!source.name) {
      // Get name from class if selected
      if (source.class) {
        if (source.class === "_hd") source.name = _loc("PF1.Spellbooks.spelllike");
        else {
          // Get class name
          const className = actor.classes[source.class]?.name;
          if (className) source.name = className;
        }
      }

      // Fallback
      if (!source.name) {
        const i18nKey = `PF1.Spellbooks.${key}`;
        if (game.i18n.has(i18nKey)) source.name = _loc(i18nKey);
        else source.name = _loc("PF1.Undefined");
      }
    }

    let img;
    if (source.class && source.class !== "_hd") {
      img = actor.itemTypes.class.find((c) => c.system.tag === source.class)?.img;
    }

    const itemData = {
      name: source.name,
      type: "spellcasting",
      img,
      system: {
        identifier: key,
        class: source.class,
        classOffset: source.autoSpellLevelCalculationFormula,
        scale: source.casterType,
        ability: source.ability,
        kind: source.kind,
        type: source.spellPreparationMode,
        asf: {
          enabled: source.arcaneSpellFailure ?? true,
        },
        cantrips: {
          enabled: source.hasCantrips ?? true,
        },
        casts: {
          formula: source.castPerDayAllOffsetFormula,
        },
        preparation: {
          formula: source.preparedAllOffsetFormula,
        },
        cl: {
          formula: source.cl?.formula,
        },
        concentration: {
        },
        slots: {
          auto: source.autoSpellLevelCalculation ?? true,
          ability: {
            auto: source.autoSpellLevels ?? true,
            formula: source.spellSlotAbilityBonusFormula,
          },
          domain: {
            formula: source.domainSlotValue,
          },
        },
        dc: {
          formula: source.baseDCFormula === pf1.config.baseSpellDC ? undefined : source.baseDCFormula,
        },
        spellPoints: {
          enabled: source.spellPoints?.useSystem ?? false,
          offset: 0, // BUG: Can not reliably convert value to offset
          maxFormula: source.spellPoints?.maxFormula,
          restore: source.spellPoints?.restoreFormula,
        },
        levels: Object.fromEntries(Object.entries(source.spells ?? {})
          .map(([key, levelData]) => {
            return [parseInt(/\d+/.exec(key)[0]), {
              ...levelData,
              castsFormula: levelData?.castPerDayOffsetFormula,
              preparedFormula: levelData?.preparedOffsetFormula,
            }];
          }),
        ),
      },
    };

    // Validate, migrate and prune
    itemData.system = new this(itemData.system, { strict: false }).toObject(true, true);

    const items = [itemData];

    const auxItemData = {
      name: `${itemData.name} (${_loc("PF1.Migration.Extracted.Casting")})`,
      type: "feat",
      img,
      sort: Math.max(0, ...actor.itemTypes.feat.map((f) => f.sort)) + CONST.SORT_INTEGER_DENSITY,
      system: {
        subType: "misc",
        description: {
          value: _loc("PF1.Migration.Extracted.Description"),
        },
        contextNotes: {},
        changes: {},
      },
      flags: {
        "pf1-next": {
          migratedFor: {
            type: "spellcasting",
            class: itemData.system.class,
            identifier: itemData.system.identifier,
          },
        },
      },
    };

    if (source.clNotes) {
      auxItemData.system.contextNotes.MIGCL1 = {
        target: `cl.profile.${itemData.system.identifier}`,
        text: source.clNotes,
      };
    }

    if (source.concentrationNotes) {
      auxItemData.system.contextNotes.MIGCN1 = {
        target: `concentration.profile.${itemData.system.identifier}`,
        text: source.concentrationNotes,
      };
    }

    if (source.concentrationFormula?.length) {
      auxItemData.system.contextNotes.MIGCONC1 = {
        target: `concentration.profile.${itemData.system.identifier}`,
        formula: source.concentrationFormula,
      };
    }

    if (!foundry.utils.isEmpty(auxItemData.system.contextNotes) || !foundry.utils.isEmpty(auxItemData.system.changes)) {
      items.push(auxItemData);
    }

    return items;
  }

  /** @override */
  prepareBaseData() {
    const preset = pf1.config.spellcasting.type[this.type];
    this.#spontaneous = preset.spontaneous ?? false;
    this.#prepared = preset.prepared ?? false;
    const isSpontaneous = this.isSemiSpontaneous;
    const isPrepared = this.isPrepared;
    const isPure = isSpontaneous !== isPrepared;
    const isHybrid = !isPure;
    this.spontaneous = isSpontaneous;
    this.prepared = isPrepared;
    this.pure = isPure;
    this.hybrid = isHybrid;

    const tables = pf1.config.casterProgression.castsPerDay[this.type];
    if (!tables[this.scale]) {
      this.scale = Object.keys(tables).at(-1);
    }

    // PF1e APG p. 31: Alchemist extracts start at 1st level and never have 0th-level cantrips.
    if (this.kind === "alchemy") this.cantrips.enabled = false;

    // TODO: Support limited cantrips with spontaneous
    if (this.isSpontaneous) this.cantrips.limited = false;
    this.cantrips.limited ??= false;

    // Turn off spell points with auto slots
    if (this.slots.auto) this.spellPoints.enabled = false;

    this.#RANGES = null;

    this.noAbilityLimit ??= false;
    if (!this.ability) this.noAbilityLimit = true;

    // @deprecated
    Object.defineProperties(this.cl, {
      autoSpellLevelTotal: {
        get() {
          foundry.utils.logCompatibilityWarning(
            "spellbook.cl.autoSpellLevelTotal is deprecated in favor of spellcasting.classOffset",
            {
              since: "PF1 v12",
              until: "PF1 v13",
            },
          );
          return this.class;
        },
        configurable: true,
        enumerable: false,
      },
    });

    // Casts per day table
    const castsPerDayTables = this.castsTable;

    // Prepare level data
    const castingPeak = castsPerDayTables.at(-1);
    this.minSpellLevel = this.cantrips.enabled ? 0 : 1;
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

      const domainSlots = this.slots.domain.formula;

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

    this.dc.formula ||= pf1.config.baseSpellDC;

    Object.defineProperties(this.spellPoints, {
      useSystem: {
        get: () => {
          foundry.utils.logCompatibilityWarning("spellcasting.spellPoints.useSystem is deprecated in favor of spellcasting.spellPoints.enabled", {
            since: "PF1 v12",
            until: "PF1 v13",
          });

          return this.spellPoints.enabled;
        },
      },

      restoreFormula: {
        get: () => {
          foundry.utils.logCompatibilityWarning("spellcasting.spellPoints.restoreFormula is deprecated in favor of spellcasting.spellPoints.restore", {
            since: "PF1 v12",
            until: "PF1 v13",
          });
          return this.spellPoints.restore;
        },
      },
    });
  }

  /** @type {boolean} */
  get isSemiSpontaneous() {
    return this.isSpontaneous || this.spellPoints?.enabled;
  }

  /** @type {boolean} */
  get isSpontaneous() {
    return this.#spontaneous;
  }

  /** @type {boolean} */
  get isPrepared() {
    return this.#prepared;
  }

  /**
   * Can cantrips be cast unlimited number of times?
   *
   * @type {boolean}
   */
  get unlimitedCantrips() {
    return this.cantrips.limited === false;
  }

  get actor() {
    const item = this.parent;
    return item.actor;
  }

  /**
   * Retrieve associated spell items
   *
   * @type {pf1.documents.ItemPF<pf1.models.item.SpellModel>[]}
   */
  get items() {
    const profileId = this.identifier;
    return this.actor?.itemTypes.spell.filter((s) => s.system.profile === profileId) ?? [];
  }

  /** @override */
  prepareDerivedData() {
    //
  }

  /** @inheritDoc */
  _prepareDependentData() {
    const actor = this.actor;

    // BUG: This thrashes data from changes
    let classLevel = 0;

    // Add HD
    if (this.class === "_hd") {
      classLevel += actor.system.attributes.hd.total;
    }
    // Add class levels
    else if (this.class && this.class in actor.classes) {
      classLevel += actor.classes[this.class]?.unlevel ?? 0;
    }

    this.cl.class += classLevel;
    // TODO: EPIC levels
    if (this.cl.class > 20) this.cl.class = 20;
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
    const actor = this.actor;

    const { isSpontaneous, isPrepared } = this;

    if (rollData) {
      rollData = { ...rollData };
      this.augmentRollData(rollData);
    }
    rollData ??= this.getRollData({ refresh: true });

    // Set CL
    let clTotal = this.cl.total;

    // HACK: Apply Wound Threshold outside of normal WT workflow since spellcasting is handled outside of normal workflow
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

    const ability = rollData.abilities?.[this.ability] ?? { total: 10, mod: 0 };

    if (this.slots.ability.auto) {
      const ablBonus = this.slots.ability.formula ? RollPF.safeRollSync(this.slots.ability.formula || "0", rollData).total : 0;
      this.slots.ability.mod = pf1.utils.getAbilityModifier(ability.total + ablBonus);
    }
    else {
      this.slots.ability.mod = 0;
    }

    if (this.slots.auto)
      this._finalizeAutoSlots(rollData);
    else
      this._finalizeManualSlots(rollData);

    // Calculate used and available slots

    // Get only spells for this profile that are prepared. At-will spells have no impact.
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
    if (this.spellPoints.enabled && this.spellPoints.maxFormula?.length) {
      /* global RollPF */
      this.spellPoints.max = RollPF.safeRollSync(this.spellPoints.maxFormula, rollData).total;
      this.spellPoints.value = this.spellPoints.max + this.spellPoints.offset;
    }
    else {
      this.spellPoints.max = 0;
    }

    this._calculateKnown();
  }

  _finalizeAutoSlots(rollData) {
    // Prepared per day table (also known spells overall)
    // Prepared spells and known spells for each spell level
    const prepTable = this.preparedTable;
    /** @type {number[]} */
    const preparedForLevels = prepTable?.[Math.min(this.classLevel - 1, prepTable?.length - 1)];

    if (!preparedForLevels) {
      this.invalidLevel = true; // TODO: Surface this to user
      return;
    }

    // Casts per day for each spell level
    const castsTable = this.castsTable;
    /** @type {number[]} */
    const castsForLevels = castsTable?.[Math.min(this.classLevel - 1, castsTable?.length - 1)];

    if (!castsForLevels) {
      this.invalidLevel = true; // TODO: Surface this to user
      return;
    }

    const { isSpontaneous, isPrepared } = this;
    const domainSlots = this.slots.domain.formula;

    const castsModAllLevels = this.casts.formula?.length
      ? RollPF.safeRollSync(this.casts.formula, rollData).total
      : 0;
    this.castsPerDayAllOffset = castsModAllLevels;

    const prepModAllLevels = this.preparation.formula?.length
      ? RollPF.safeRollSync(this.preparation.formula, rollData).total
      : 0;
    this.preparedAllOffset = prepModAllLevels;

    for (const [levelKey, levelData] of Object.entries(this.levels)) {
      if (levelData.invalid) continue;

      const level = parseInt(levelKey);
      rollData.sl = level;

      if (this.slots.ability.auto)
        levelData.slots.ability = this.constructor.getAbilitySlotMod(this.slots.ability.mod, level);
      else
        levelData.slots.ability = null;

      // Casts
      let castsPerDay = castsForLevels[level] ?? NaN;
      if (level === 0 && !this.cantrips.enabled) castsPerDay = NaN;
      levelData.slots.base = castsPerDay + (levelData.slots.ability || 0);
      levelData.casts.base = castsPerDay;
      levelData.casts.max = castsPerDay;

      // Limited cantrips
      if (level === 0 && this.cantrips.limited && !Number.isFinite(levelData.casts.max)) {
        castsPerDay = preparedForLevels[level];
        levelData.casts.max = castsPerDay;
        levelData.casts.base = castsPerDay;
      }

      // Infinite casts, not much else to it
      if (castsPerDay === Infinity) {
        levelData.casts.max = Infinity;
      }
      // Regular casts
      else if (Number.isFinite(castsPerDay)) {
        const castsOffset = levelData.castsFormula?.length
          ? RollPF.safeRollSync(levelData.castsFormula, rollData).total
          : 0;

        levelData.offset = castsOffset;

        levelData.casts.max += (levelData.slots.ability || 0) + castsModAllLevels + castsOffset;
        if (isPrepared && level > 0) levelData.casts.max += domainSlots; // Prepared and Hybrid get domains as extra casts
      }
      // All other cases
      else {
        levelData.casts.max = NaN;
      }

      // Preparation
      const preparedForLevel = preparedForLevels[level];
      levelData.preparation.base = preparedForLevel;
      levelData.preparation.max = preparedForLevel;

      levelData.max = 0;

      if (Number.isFinite(preparedForLevel)) {
        const prepOffset = levelData.preparedFormula?.length
          ? RollPF.safeRollSync(levelData.preparedFormula, rollData).total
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

      // Pure prepared spellbooks use preparation.max as their daily slot ceiling.
      // Spontaneous and hybrid (Arcanist, ACG p. 9) spellbooks have two independent limits:
      // preparation.max (distinct spells prepared/known) vs casts.max (daily cast slots).
      if (isSpontaneous)
        levelData.max += levelData.casts.max;
      else
        levelData.max += levelData.preparation.max;

      levelData.slots.max = levelData.max;
      levelData.slots.total = levelData.max;
      if (Number.isFinite(levelData.value)) {
        levelData.casts.unused = levelData.value;
      }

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

  _finalizeManualSlots(rollData) {
    const { isSpontaneous } = this;
    const domainSlots = this.slots.domain.formula;

    for (let level = this.cantrips.enabled ? 0 : 1; level < 10; level++) {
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

      if (this.slots.ability.auto && Number.isFinite(maxSlots)) {
        levelData.slots.ability = this.constructor.getAbilitySlotMod(this.slots.ability.mod, level);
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

      if (level === 0 && this.cantrips.limited === false) {
        levelData.casts.max = Infinity;
      }

      // Update unused
      levelData.casts.unused = levelData.value;
    }
  }

  _calculateKnown() {
    if (this.isPrepared) return;
  }

  /**
   * @internal
   * @param {pf1.models.components.Change[]} changes
   */
  _prepareChanges(changes) {
    const item = this.parent;
    const actor = item.actor;

    const aliases = {
      class: `classes.${this.class}`,
      cl: `spells.${this.identifier}.cl.total`,
    };

    // CASTER LEVEL
    const clTarget = `cl.profile.${this.identifier}`;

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
    if (this.slots.auto && this.classOffset) {
      const ch = new pf1.models.components.MetaChange({
        formula: this.classOffset,
        target: `castingClassLevel.${this.identifier}`,
        flavor: _loc("PF1.Spellcasting.Config.ClassLevelOffset.Label"),
        builtIn: true,
      });
      ch.setAliases(aliases);
      ch.constraints = {
        min: 0,
        // max: 20, // TODO: Epic levels
      };
      changes.push(ch);
    }

    // CONCENTRATION
    const concentrationTarget = `concentration.profile.${this.identifier}`;
    changes.push(
      new pf1.models.components.MetaChange({
        target: concentrationTarget,
        formula: `@spells.${this.identifier}.cl.total`,
        flavor: _loc("PF1.CasterLevel.Label"),
        builtIn: true,
      }),
    );

    if (this.ability) {
      changes.push(
        new pf1.models.components.MetaChange({
          target: concentrationTarget,
          formula: `@abilities.${this.ability}.mod`,
          flavor: _loc("PF1.Spellcasting.Ability"),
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

  /** @inheritDoc */
  static pruneData(source) {
    // Level data
    for (const levelData of Object.values(source.levels ?? {})) {
      SpellLevelModel.pruneData(levelData);
    }

    // Spell points
    if (source.spellPoints?.enabled === true) {
      if (!source.spellPoints.maxFormula) delete source.spellPoints.maxFormula;
      if (!source.spellPoints.restore) delete source.spellPoints.restore;
    }
    else {
      delete source.spellPoints;
    }

    if (source.dc) {
      if (!source.dc.notes) delete source.dc.notes;
      if (!source.dc.formula) delete source.dc.formula;
      if (foundry.utils.isEmpty(source.dc)) delete source.dc;
    }

    if (source.cl) {
      if (!source.cl.notes) delete source.cl.notes;
      if (!source.cl.formula) delete source.cl.formula;
      if (foundry.utils.isEmpty(source.cl)) delete source.cl;
    }

    if (source.concentration) {
      if (!source.concentration.formula) delete source.concentration.formula;
      if (!source.concentration.notes) delete source.concentration.notes;
      if (foundry.utils.isEmpty(source.concentration)) delete source.concentration;
    }

    if (source.slots) {
      if (source.slots.ability) {
        if (!source.slots.ability.formula) delete source.slots.ability.formula;
        if (source.slots.ability.auto !== false) delete source.slots.ability.auto;
        if (foundry.utils.isEmpty(source.slots.ability)) delete source.slots.ability;
      }
      if (!source.slots.domain) delete source.slots.domain;
      if (source.slots.auto !== false) delete source.slots.auto;
      if (foundry.utils.isEmpty(source.slots)) delete source.slots;
    }

    if (source.preparation) {
      if (!source.preparation.formula) delete source.preparation.formula;
      if (foundry.utils.isEmpty(source.preparation)) delete source.preparation;
    }

    if (source.casts) {
      if (!source.casts.formula) delete source.casts.formula;
      if (foundry.utils.isEmpty(source.casts)) delete source.casts;
    }

    if (!source.cantrips?.enabled) delete source.cantrips;
    if (!source.asf?.enabled) delete source.asf;
    if (!source.ability) delete source.ability;
    if (!source.class) delete source.class;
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

    const actor = this.actor;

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

  /**
   * Return spell slot modifier from ability score modifier.
   *
   * @example
   * ```js
   * pf1.models.item.SpellcastingModel.getAbilitySlotMod(2, 1); // => 1
   * pf1.models.item.SpellcastingModel.getAbilitySlotMod(6, 1); // => 2
   * pf1.models.item.SpellcastingModel.getAbilitySlotMod(6, 7); // => 0
   * ```
   *
   * @public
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
   * @param {pf1.documents.ItemPF<pf1.models.item.ClassModel> | object} cls - Class or its data
   * @param {Array<string>|Set<string>} existingIds - Existing profile IDs for ID generation
   * @returns {object} - Item data
   */
  static fromClassData(cls, existingIds = new Set()) {
    if (Array.isArray(existingIds)) existingIds = new Set(existingIds);

    const casting = foundry.utils.mergeObject({}, cls.system.casting);

    // Add defaults when unconfigured
    casting.type ??= "prepared";
    casting.class ??= cls.system.tag || "_hd";
    casting.scale ??= casting.progression || "high";
    casting.spells ??= "arcane";
    casting.ability ??= "int";
    casting.cantrips ??= true;
    casting.domain ??= 1;
    casting.offset ??= 0;
    if (casting.offset !== 0) casting.offset = String(casting.offset);

    // Determine new profile ID
    let profileId = casting.class;
    if (profileId === "_hd") profileId = "sl"; // Transition _hd to sl

    let i = 2;
    while (existingIds.has(profileId)) {
      // Invent new ID
      profileId = `${casting.class}${i++}`;
    }

    if (!casting.name && casting.class) {
      if (casting.class === "_hd") {
        casting.name = _loc("PF1.Spellbooks.spelllike");
      }
      else {
        casting.name = cls.name;
      }
    }

    if (!casting.name) throw new Error("Can not create a nameless spellcasting profile");

    const sourceClassId = cls?.id ?? cls?._id ?? null;
    const itemData = {
      name: casting.name,
      type: "spellcasting",
      img: casting.img || cls.img,
      flags: {
        "pf1-next": {
          isSpellLike: false,
          ...(sourceClassId ? { sourceClassId } : {}),
        },
      },
      system: {
        identifier: profileId,
        kind: casting.spells,
        class: casting.class,
        type: casting.type,
        scale: casting.scale,
        ability: casting.ability,
        asf: {
          enabled: casting.spells === "arcane",
        },
        cantrips: {
          enabled: casting.cantrips,
        },
        slots: {
          domain: {
            formula: casting.domain,
          },
        },
        cl: {
          formula: casting.offset ? String(casting.offset) : "",
        },
      },
    };

    return itemData;
  }

  /**
   * Special roll data augmentation override
   *
   * @override
   */
  getRollData(options) {
    const result = { ...this.parent.actor?.getRollData(options) };

    this.augmentRollData(result);

    return result;
  }

  /**
   * Special roll data augmentation override
   *
   * @param {object} result
   */
  augmentRollData(result) {
    result.cl = this.cl.total;

    // Add `@class` shortcut to `@classes[classTag]`
    if (this.class === "_hd") {
      // TODO: Generalize HD/Level access
      result.class = { level: result.attributes.hd?.total ?? result.details?.level?.value ?? 0 };
    }
    else result.class = result.classes?.[this.class] ?? {};

    // Add `@spellcasting` shortcut to `@spells[profileId]`
    result.spellcasting = result.spells[this.identifier];
    result.spellbook = result.spellcasting; // @deprecated

    result.ablMod = result.spellcasting?.abilityMod;
    result.mod = result.ablMod;

    // Add `@sp`
    if (this.spellPoints.enabled) {
      result.sp = result.spellcasting?.spellPoints;
    }
  }

  /**
   * Restore spellbook used slots and spellpoints.
   *
   * @category Deprecated
   * @param {object} [options] Additional options
   * @param {boolean} [options.commit=true] If false, return update data object instead of directly updating the item.
   * @param {object} [options.rollData] Roll data
   * @returns {Promise<ReturnType<typeof this.update> | object | void>} Result of update or the update data.
   */
  async resetUsage({ commit = false } = {}) {
    const updateData = {};

    if (this.spellPoints.enabled) {
      // Try to roll restoreFormula, fall back to restoring max spell points
      let newOffset = 0;
      if (this.spellPoints.restore) {
        const rollData = this.getRollData();
        const restoreRoll = await RollPF.safeRoll(
          this.spellPoints.restore,
          rollData,
          undefined,
          undefined,
          { allowInteractive: false },
        );
        if (restoreRoll.err) console.error(restoreRoll.err, this.spellPoints.restore);
        else newOffset = Math.min(restoreRoll.total, this.spellPoints.max) - this.spellPoints.max;
      }
      updateData["system.spellPoints.offset"] = Math.clamp(newOffset, -this.spellPoints.max, 0);
    }
    // Restore spell slots
    else {
      for (const [level, levelData] of Object.entries(this.levels)) {
        if (Number.isFinite(levelData.max)) {
          updateData[`system.levels.${level}.value`] = levelData.max || 0;
        }
      }
    }

    if (commit) return this.parent.update(updateData);
    return updateData;
  }

  /** @inheritDoc */
  _updateIndirect(subject, value) {
    if (subject.length === 1 && subject[0] === "sp") {
      return this.parent.update({ "system.spellPoints.offset": value - this.spellPoints.max });
    }

    return super._updateIndirect(subject, value);
  }

  /**
   * Roll a concentration check using a particular profile of this actor
   *
   * @todo
   * - Add support for concentration check type, e.g. defensive casting
   *
   * @category User
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollConcentration(options = {}) {
    options.skipDialog ??= pf1.utils.internal.getSkipDialog("skipRollDialogs", options.event?.shiftKey);

    /** @type {pf1.documents.ItemPF} */
    const item = this.getNearestDocument(),
      actor = item.actor;

    const rollData = options.rollData ? { ...options.rollData } : this.getRollData();
    if (options.rollData) this.augmentRollData(rollData);
    rollData.sl = options?.sl ?? options.item?.spellLevel;
    rollData.damage = options?.damage ?? 0;

    const notes = {
      generic: await actor.getContextNotesParsed(`spell.concentration.${this.identifier}`, { rollData }),
      action: [],
    };

    /** @type {string[]} */
    const parts = [];

    const token = options.token ?? actor.token;
    const rollOptions = {
      ...options,
      parts,
      rollData,
      subject: { core: "concentration", profile: this.identifier },
      flavor: _loc("PF1.Concentration.Check.Label"),
      notes,
      actions: pf1.registry.actions.concentration.contents,
      speaker: ChatMessage.getSpeaker({ actor, token }),
    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollConcentration", "pf1.roll.concentration.configure", true, actor, rollOptions, this.identifier) === false) return;
    if (Hooks.call("pf1.roll.concentration.configure", actor, this, rollOptions) === false) return;

    let actionId = options.action;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        rollTermFormula: rollOptions.dice,
        classes: ["roll-concentration"],
      });

      if (formData === null) return;
      rollOptions.formData = formData;

      actionId = formData.action;
    }

    const targets = [`system.spells.${this.identifier}.concentration.total`];
    if (actionId) {
      targets.push(`system.magic.concentration.${actionId}`);
      notes.action.push(...await actor.getContextNotesParsed(`concentration.action.${actionId}`, { rollData }));
    }

    // Add changes
    const validChanges = actor.getPathChanges(...targets);

    Hooks.callAll("pf1.roll.concentration.changes", actor, this, rollOptions, validChanges);

    const changeParts = pf1.utils.changes.getHighestChanges(validChanges)
      .map((c) => c.formulaPart);
    parts.push(...changeParts);

    // Add Wound Thresholds info
    if (this.cl.woundPenalty) {
      const wT = actor.getWoundThresholdData();
      if (wT.valid) {
        const label = pf1.config.woundThresholdConditions[wT.level];
        notes.generic.push({ text: label });

        const penalty = this.cl.woundPenalty || 0;
        parts.push(pf1.utils.formula.combineFlavor(penalty, label));
      }
    }

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollConcentration", "pf1.roll.concentration", false, actor, result.message, this.identifier);
      Hooks.callAll("pf1.roll.concentration", actor, this, result);
    }

    return result;
  }

  /**
   * Roll a Caster Level check using a particular spellcasting profile of this actor
   *
   * @category User
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollCasterLevel(options = {}) {
    options.skipDialog ??= pf1.utils.internal.getSkipDialog("skipRollDialogs", options.event?.shiftKey);

    /** @type {pf1.documents.ItemPF<SpellcastingModel>} */
    const item = this.getNearestDocument(),
      actor = item.actor;

    const rollData = options.rollData ? { ...options.rollData } : this.getRollData();
    if (options.rollData) this.augmentRollData(rollData);

    const notes = {
      generic: await actor.getContextNotesParsed(`spell.cl.${this.identifier}`, { rollData }),
    };

    const parts = [];
    const token = options.token ?? actor.token;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      subject: { core: "cl", profile: this.identifier },
      flavor: _loc("PF1.CasterLevel.Check"),
      notes,
      speaker: ChatMessage.getSpeaker({ actor, token }),
    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollCl", "pf1.roll.cl.configure", true, actor, rollOptions, this.identifier) === false) return;
    if (Hooks.call("pf1.roll.cl.configure", actor, this, rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        rollTermFormula: rollOptions.dice,
        classes: ["roll-caster-level"],
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    // Add changes
    const clTarget = `system.spells.${this.identifier}.cl.total`;
    const validChanges = actor.getPathChanges(clTarget);

    Hooks.callAll("pf1.roll.cl.changes", actor, this, rollOptions, validChanges);

    const changeParts = pf1.utils.changes.getHighestChanges(validChanges)
      .map((c) => c.formulaPart);
    parts.push(...changeParts);

    // Add Wound Thresholds info
    if (this.cl.woundPenalty) {
      const wT = actor.getWoundThresholdData();
      if (wT.valid) {
        const label = pf1.config.woundThresholdConditions[wT.level];
        notes.generic.push({ text: label });

        const penalty = this.cl.woundPenalty || 0;
        parts.push(pf1.utils.formula.combineFlavor(penalty, label));
      }
    }

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollCl", "pf1.roll.cl", false, actor, result.message, this.identifier);
      Hooks.callAll("pf1.roll.cl", actor, this, result);
    }

    return result;
  }

  /**
   * @deprecated - Use .classOffset instead
   */
  get autoSpellLevelCalculationFormula() {
    foundry.utils.logCompatibilityWarning("spellcasting.autoSpellLevelCalculationFormula is deprecated in favor of spellcasting.classOffset", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.classOffset;
  }

  /**
   * @deprecated - Use .scale instead
   */
  get casterType() {
    foundry.utils.logCompatibilityWarning("spellcasting.casterType is deprecated in favor of spellcasting.scale", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.scale;
  }

  /**
   * Alias to .cantrips.enabled
   */
  get hasCantrips() {
    return this.cantrips.enabled;
  }

  /**
   * @deprecated - Use .type instead
   */
  get spellPreparationMode() {
    foundry.utils.logCompatibilityWarning("spellcasting.spellPreparationMode is deprecated in favor of spellcasting.type", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.type;
  }

  /**
   * @deprecated - No replacment.
   */
  get inUse() {
    foundry.utils.logCompatibilityWarning("spellcasting.inUse is deprecated with no replacement", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return true;
  }

  /**
   * Alias for .spellPoints.enabled
   */
  get usesSpellpoints() {
    return this.spellPoints.enabled;
  }

  get isSchool() {
    return this.kind !== "divine";
  }

  /**
   * Casts per day table
   *
   * @returns {number[][]}
   */
  get castsTable() {
    return pf1.config.casterProgression.castsPerDay[this.type]?.[this.scale] ?? null;
  }

  /**
   * Prepared per day table
   *
   * @returns {number[][]}
   */
  get preparedTable() {
    return pf1.config.casterProgression.spellsPreparedPerDay[this.type]?.[this.scale] ?? null;
  }

  /**
   * Effective class level
   *
   * @returns {nubmer}
   */
  get classLevel() {
    return this.cl.class;
  }

  /**
   * @deprecated - Use .preparation.formula instead
   */
  get preparedAllOffsetFormula() {
    foundry.utils.logCompatibilityWarning("spellcasting.preparedAllOffsetFormula is deprecated in favor of spellcasting.preparation.formula", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.preparation.formula;
  }

  /**
   * @deprecated - Use .casts.formula instead
   */
  get castPerDayAllOffsetFormula() {
    foundry.utils.logCompatibilityWarning("spellcasting.castPerDayAllOffsetFormula is deprecated in favor of spellcasting.casts.formula", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.casts.formula;
  }

  /**
   * @deprecated - Use .asf.enabled instead
   */
  get arcaneSpellFailure() {
    foundry.utils.logCompatibilityWarning("spellcasting.arcaneSpellFailure is deprecated in favor of spellcasting.asf.enabled", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.asf.enabled;
  }

  /**
   * @deprecated - Use .slots.auto instead.
   */
  get autoSpellLevelCalculation() {
    foundry.utils.logCompatibilityWarning("spellcasting.autoSpellLevelCalculation is deprecated in favor of spellcasting.slots.auto", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.slots.auto;
  }

  /**
   * @deprecated - Use .slots.ability.auto instead.
   */
  get autoSpellLevels() {
    foundry.utils.logCompatibilityWarning("spellcasting.autoSpellLevels is deprecated in favor of spellcasting.slots.ability.auto", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.slots.ability.auto;
  }

  /**
   * @deprecated - Use .slots.ability.formula instead.
   */
  get spellSlotAbilityBonusFormula() {
    foundry.utils.logCompatibilityWarning("spellcasting.spellSlotAbilityBonusFormula is deprecated in favor of spellcasting.slots.ability.formula", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.slots.ability.formula;
  }

  /**
   * @deprecated - Use .slots.domain.formula instead.
   */
  get domainSlotValue() {
    foundry.utils.logCompatibilityWarning("spellcasting.domainSlotValue is deprecated in favor of spellcasting.slots.domain.formula", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.slots.domain.formula;
  }

  /**
   * @deprecated - Use .dc.formula instead.
   */
  get baseDCFormula() {
    foundry.utils.logCompatibilityWarning("spellcasting.baseDCFormula is deprecated in favor of spellcasting.dc.formula", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.dc.formula;
  }

  /**
   * @deprecated - Use `.levels` instead.
   */
  get spells() {
    foundry.utils.logCompatibilityWarning("spellcasting.spells is deprecated in favor of spellcasting.levels", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    const result = {};

    for (const [level, info] of Object.entries(this.levels)) {
      result[`spell${level}`] = info;
    }

    return result;
  }
}
