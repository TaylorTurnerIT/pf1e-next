import { BaseItemModel } from "./base-item-model.mjs";

import { RollPF } from "@dice/roll.mjs";

export class ClassModel extends BaseItemModel {
  static metadata = Object.freeze({
    ...super.metadata,
    type: "class",
    label: "CONFIG.Item.typeLabels.class",
  });

  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false };
    const optionalString = { ...optional, nullable: false };
    const optionalObject = { ...optional };
    const optionalArray = { ...optional };

    const { FormulaField } = pf1.models.fields;

    const schema = {
      ...super.defineSchema(),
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
    };

    // Add base datamodel extensions
    schema.links.fields.classAssociations = new fields.ArrayField(
      new fields.EmbeddedDataField(pf1.models.components.LinkModel),
      { ...optionalArray }
    );

    return schema;
  }

  /**
   * @internal
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    await super._preUpdate(changed, context, user);
    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    // Set level marker
    if (changed.system.level !== undefined && changed.system.level !== this.level) {
      context.pf1 ??= {};
      context.pf1.item ??= {};
      context.pf1.item[this.id] ??= {};
      context.pf1.item[this.id].oldLevel = this.level;
    }

    // Ensure class associations remain in level order
    const classLinks = changed.system.links?.classAssociations;
    if (classLinks?.length) {
      for (const link of classLinks) link.level ||= 1;
      classLinks.sort((a, b) => a.level - b.level);
    }
  }

  static migrateData(source) {
    // .levels to .level
    // Since 2022-08-02
    if (typeof source.levels === "number") {
      source.level ??= source.levels;
    }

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

    return super.migrateData(source);
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source) return;

    if (!(source.babFormula?.length > 0)) delete source.babFormula;
    if (source.bab !== "custom") delete source.babFormula;
    if (!(source.customHD?.length > 0)) delete source.customHD;

    // FCB
    if (source.fc) {
      if (!source.fc.hp?.value) delete source.fc.hp?.value;
      if (foundry.utils.isEmpty(source.fc.hp)) delete source.fc.hp;

      if (!source.fc.skill?.value) delete source.fc.skill?.value;
      if (foundry.utils.isEmpty(source.fc.skill)) delete source.fc.skill;

      if (!source.fc.alt?.value) delete source.fc.alt?.value;
      if (!source.fc.alt?.notes) delete source.fc.alt?.notes;
      if (foundry.utils.isEmpty(source.fc.alt)) delete source.fc.alt;

      if (foundry.utils.isEmpty(source.fc)) delete source.fc;
    }

    if (source.savingThrows) {
      if (source.savingThrows.fort?.value !== "custom") delete source.savingThrows.fort?.custom;
      if (source.savingThrows.ref?.value !== "custom") delete source.savingThrows.ref?.custom;
      if (source.savingThrows.will?.value !== "custom") delete source.savingThrows.will?.custom;
    }

    // Casting
    if (source.casting) {
      if (!source.casting?.type) delete source.casting;
      if (source.casting?.domain === null) delete source.casting.domain;
      if (source.casting?.offset === null) delete source.casting.offset;

      if (foundry.utils.isEmpty(source.casting)) delete source.casting;
    }

    // Wealth & Alignment
    if (!source.wealth) delete source.wealth;
    if (!source.alignment) delete source.alignment;

    // Class associations
    if (source.links) {
      if (foundry.utils.isEmpty(source.links.classAssociations)) delete source.links.classAssociations;
    }

    if (source.sources?.length) {
      for (const src of source.sources) {
        pf1.models.components.SourceModel.pruneData(src);
      }
    }

    if (!(source.hp > 0)) delete source.hp;

    super.pruneData(source);
  }

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    // Initialize values if missing. Done here instead of the datamodel to avoid unnecessary storage of the initial value.

    this.subType ||= "base";
    this.hp ??= 0;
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

    const useFractional = pf1.settings.fractional;

    // Prepare base save
    const saveFormulas = useFractional
      ? pf1.config.classFractionalSavingThrowFormulas
      : pf1.config.classSavingThrowFormulas;

    for (const saveId of Object.keys(pf1.config.savingThrows)) {
      const classType = this.subType || "base";
      let formula;
      const saveData = this.savingThrows[saveId];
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

  /**
   * @override
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Feed info back to actor
    // Unlinked actors sometimes call item prep when actor isn't prepped and they're lacking .system
    if (this.parent.actor?.system) this._registerOnActor();
  }

  /**
   * Register this item on actor in relevant places.
   *
   * @internal
   * @returns {void}
   */
  _registerOnActor() {
    const classes = this.parent.actor?.classes;
    if (!classes) return; // actor prep has not run for some reason (unlinked actor)

    const item = this.parent;

    // Don't record a link of tag is missing or empty.
    if (!this.tag) return void console.error("Class doesn't have a tag", item);

    if (!this.subType) console.warn(`${item.name} lacks class type`, item);

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get("pf1", "healthConfig");
    const classHpConfig = hpConfig.getClassHD(item);

    const isBaseClass = (this.subType || "base") === "base";
    const isMythic = this.subType === "mythic";

    classes[this.tag] = {
      _id: item.id,
      level: this.level,
      unlevel: this.level,
      name: item.name,
      hd: this.hd,
      hitDice: this.hitDice,
      mythicTier: this.mythicTier,
      bab: this.bab,
      hp: classHpConfig.auto,
      type: this.subType,
      isBase: isBaseClass,
      isMythic,
      savingThrows: {
        fort: this.savingThrows.fort.base,
        ref: this.savingThrows.ref.base,
        will: this.savingThrows.will.base,
      },
      fc: {
        hp: isBaseClass ? this.fc.hp.value : 0,
        skill: isBaseClass ? this.fc.skill.value : 0,
        alt: isBaseClass ? this.fc.alt.value : 0,
      },
    };
  }

  // SYSTEM FUNCTION OVERRIDES

  /** @inheritDoc */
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

  /**
   * @remarks This item type can not be recharged.
   * @override
   */
  recharge() {
    return;
  }

  // OUTER DATA OPERATION HANDLERS

  /**
   * Add or remove class associations on level change.
   *
   * Called from ItemBasePF._onXOperation functions
   *
   * @param {number} curLevel Current level, before the change.
   * @param {number} newLevel New level, after the change.
   * @param {object} [options] - Additional options
   * @param {"delete"|"update"|"create"} [options.event] - Relevant event
   */
  async _onLevelChange(curLevel = 0, newLevel = 0, { event } = {}) {
    const actor = this.parent.actor;
    if (!actor) return;

    if (curLevel === newLevel) return;

    // Add items associated to this class
    if (newLevel > curLevel) {
      const associations = this.links.classAssociations;
      const newAssociations = associations.filter((link) => link.level > curLevel && link.level <= newLevel);

      const sources = new Map();

      const newItems = [];
      for (const link of newAssociations) {
        const item = await fromUuid(link.uuid);
        if (!item) {
          const msg = `Could not find class association: ${link.uuid}`;
          console.warn(link.uuid, msg, this);
          ui.notifications?.warn(msg, { console: false });
          continue;
        }

        sources.set(item.uuid, link);

        // Apply Foundry's transformations for importing (automatically calls .toObject())
        // This adds _stats.compendiumSource, removes extraneous permissions, resets sorting, etc.
        const itemData = game.items.fromCompendium(item, { clearFolder: true });

        // Set associated class
        itemData.system.class = this.tag;

        newItems.push({ data: itemData, link });
      }

      if (newItems.length) {
        const itemsCreationData = newItems.sort((a, b) => a.link.level - b.link.level).map((o) => o.data);
        // Put new items at end of their types
        const _typeSorting = {};
        for (const item of itemsCreationData) {
          _typeSorting[item.type] ??= actor.itemTypes[item.type].sort((a, b) => b.sort - a.sort)[0]?.sort ?? 0;
          _typeSorting[item.type] += CONST.SORT_INTEGER_DENSITY;
          item.sort = _typeSorting[item.type];
        }
        const items = await actor.createEmbeddedDocuments("Item", itemsCreationData);

        const classAssociations = {};
        const updateData = { flags: { pf1: { links: { classAssociations } } } };
        for (const item of items) {
          const link = sources.get(item._stats?.compendiumSource);

          // Set class association flags
          classAssociations[item.id] = link?.level ?? 1;
        }

        await this.parent.update(updateData, { render: false });
      }
    }
    // Remove items associated to this class
    else if (newLevel < curLevel) {
      const associations = foundry.utils.deepClone(this.parent.getFlag("pf1", "links.classAssociations") || {});

      const itemIds = [];
      for (const [id, level] of Object.entries(associations)) {
        const item = actor.items.get(id);
        if (!item) {
          delete associations[id];
          continue;
        }

        if (level > newLevel) {
          itemIds.push(item.id);
          delete associations[id];
        }
      }

      if (event !== "delete") await this.parent.setFlag("pf1", "links.classAssociations", associations);

      await Item.implementation.deleteDocuments(itemIds, { parent: actor });
    }

    // Call level change hook
    Hooks.callAll("pf1ClassLevelChange", this.parent.actor, this, curLevel, newLevel);
  }
}
