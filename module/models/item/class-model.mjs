import * as PF1CONST from "../../const.mjs";
import { BaseItemModel } from "./abstract/base-item-model.mjs";
import { getVigilanteBabRate } from "@root/rules/prestige-and-fractional.ts";

import { RollPF } from "@dice/roll.mjs";

/**
 * Resolve Vigilante specialization (`"avenger"` -> full BAB, `"stalker"` -> 3/4 BAB, UI p. 11)
 * from the Vigilante class item or owning actor flags/features.
 * Returns `null` for non-Vigilante classes or when no specialization is declared.
 *
 * @param {object} classModel
 * @param {object | null | undefined} [actor]
 * @returns {"avenger" | "stalker" | null}
 */
export function resolveVigilanteSpecialization(classModel, actor = classModel?.parent?.actor) {
  const tag = String(classModel?.tag ?? "").trim().toLowerCase();
  const className = String(classModel?.parent?.name ?? "").trim().toLowerCase();
  if (tag !== "vigilante" && className !== "vigilante") return null;

  const normalizeSpec = (raw) => {
    if (typeof raw !== "string") return null;
    const norm = raw.trim().toLowerCase();
    if (norm === "avenger") return "avenger";
    if (norm === "stalker") return "stalker";
    return null;
  };

  const candidates = [
    classModel?.specialization,
    classModel?.parent?.flags?.["pf1-next"]?.vigilanteSpecialization,
    classModel?.parent?.flags?.["pf1-next"]?.specialization,
    actor?.flags?.["pf1-next"]?.vigilanteSpecialization,
    actor?.flags?.["pf1-next"]?.classSpecializations?.vigilante,
    actor?.flags?.["pf1-next"]?.subsystemsHub?.vigilanteSpecialization,
  ];
  for (const cand of candidates) {
    const matched = normalizeSpec(cand);
    if (matched) return matched;
  }

  if (classModel?.flags?.boolean?.avenger) return "avenger";
  if (classModel?.flags?.boolean?.stalker) return "stalker";

  const items = actor?.items;
  if (items && typeof items[Symbol.iterator] === "function") {
    for (const item of items) {
      if (!item || item.type !== "feat" || item.system?.disabled) continue;
      const itemTag = String(item.system?.tag ?? "").trim().toLowerCase();
      if (itemTag === "avenger" || itemTag === "vigilante-avenger" || itemTag === "vigilante_avenger") {
        return "avenger";
      }
      if (itemTag === "stalker" || itemTag === "vigilante-stalker" || itemTag === "vigilante_stalker") {
        return "stalker";
      }
      const nm = String(item.name ?? "").trim();
      if (/^(?:vigilante\s+specialization\s*[:(\-–—]\s*)?avenger\b/i.test(nm)
        || /\bvigilante\b.*\bavenger\b|\bavenger\b.*\bspecialization\b/i.test(nm)) {
        return "avenger";
      }
      if (/^(?:vigilante\s+specialization\s*[:(\-–—]\s*)?stalker\b/i.test(nm)
        || /\bvigilante\b.*\bstalker\b|\bstalker\b.*\bspecialization\b/i.test(nm)) {
        return "stalker";
      }
    }
  }

  return null;
}

/**
 * Class-like item data model
 *
 * For base classes, NPC classes, racial HD, and mythic paths.
 *
 * @hideconstructor
 */
export class ClassModel extends BaseItemModel {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    ...super.metadata,
    type: "class",
    label: "CONFIG.Item.typeLabels.class",
    supplementLevel: true,
    passive: true,
  });

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false };
    const optionalString = { ...optional, nullable: false };
    const optionalObject = { ...optional };

    const { FormulaField } = pf1.models.fields;

    const schema = {
      ...super.defineSchema({ subType: "base" }),
      // Class specific
      level: new fields.NumberField({ integer: true, min: 0, initial: 1, nullable: false }),
      hd: new fields.NumberField({ integer: true, min: 0, initial: 8, nullable: false }), // HD size
      progression: new fields.StringField({ ...optional }),
      customHD: new FormulaField(), // Custom HD quantity
      hp: new fields.NumberField({ integer: true, min: 0, required: false, nullable: false }), // Total hit points, unneeded with auto hit points
      bab: new fields.StringField({ initial: "low" }),
      babFormula: new FormulaField(),
      specialization: new fields.StringField({ ...optionalString }),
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
          hp: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, integer: true, initial: 0, label: "PF1.FavouredClass.hp.many" }),
            },
            { ...optionalObject },
          ),
          skill: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, integer: true, initial: 0, label: "PF1.FavouredClass.skill.many" }),
            },
            { ...optionalObject },
          ),
          alt: new fields.SchemaField(
            {
              value: new fields.NumberField({ min: 0, integer: true, initial: 0, label: "PF1.FavouredClass.alt.many" }),
              notes: new fields.StringField({ label: "PF1.Notes" }),
            },
            { ...optionalObject },
          ),
        },
        { ...optionalObject },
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
        { ...optionalObject },
      ),
    };

    return schema;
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

    // Set level marker
    // Must record it even if not changed in case of forced replacement
    if (changed.system.level !== undefined) {
      context.pf1 ??= {};
      context.pf1.item ??= {};
      context.pf1.item[this.parent.id] ??= {};
      context.pf1.item[this.parent.id].level = this.level;
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    const isMigration = context.pf1?.action === "migration";
    if (isMigration) return;

    const oldLevel = context.pf1?.item?.[this.parent.id]?.level;
    if (oldLevel !== undefined && oldLevel !== this.level) {
      const level = {
        previous: oldLevel,
        new: this.level,
      };

      pf1.utils.internal.callOldHook("pf1ClassLevelChange", "pf1.item.level", false, this.parent.actor, this.parent, oldLevel, this.level);
      Hooks.callAll("pf1.item.level", this.parent, level);

      if (game.user.id === userId) {
        this.parent._executeScriptCalls("changeLevel", { level });
      }
    }
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    // .levels to .level
    // Since 2022-08-02
    if (typeof source.levels === "number") {
      source.level ??= source.levels;
    }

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

    if (source.customHD?.length) {
      source.progression ||= "custom";
    }

    // Move classAssociations to supplements
    // @since PF1 v12
    if (source.links?.classAssociations?.length) {
      foundry.utils.setProperty(source, "_pending.classAssociations", source.links.classAssociations);
    }

    return super.migrateData(source, ...args);
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (!source) return;

    if (!source.progression?.length) delete source.progression;

    if (!(source.babFormula?.length > 0)) delete source.babFormula;
    if (source.bab !== "custom") delete source.babFormula;
    if (!source.specialization) delete source.specialization;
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

    if (!(source.hp > 0)) delete source.hp;

    super.pruneData(source);
  }

  // DATA PREPARATION

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareBaseData() {
    super.prepareBaseData();

    // Initialize values if missing. Done here instead of the datamodel to avoid unnecessary storage of the initial value.

    this.hp ??= 0;
    this.description ??= {};
    this.fc ??= {};
    this.fc.alt ??= {};
    this.fc.skill ??= {};
    this.fc.hp ??= {};
    this.casting ??= {};
    this.flags ??= {};
    this.links ??= {};
    this.links.children ??= [];
    this.links.supplements ??= [];
    this.classSkills ??= new Set();

    this.tags ??= [];
    this.sources ??= [];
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
    this.hitDice = 0;
    this.mythicTier = 0;

    const isMythic = this.subType === "mythic";

    // Special cases for level 0
    if (this.level === 0) {
      // NOP
    }
    // Mythic
    else if (isMythic) {
      this.mythicTier = this.level;
    }
    // Alternate HD progression
    else if (this.progression) {
      const rollData = { item: { level: this.level }, level: this.level };
      let formula;
      if (this.progression === "custom") formula = this.customHD;
      else formula = pf1.config.hitDieProgression[this.progression]?.formula;
      this.hitDice = RollPF.safeRollSync(formula || "0", rollData).total;
    }
    // Normal case
    else {
      this.hitDice = this.level;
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
      }
      else if (this.hitDice > 0) {
        formula = saveFormulas[classType][saveType];
      }
      else {
        // PF1e RAW: A 0-HD / 0-level class grants +0 base save and does not grant the +2 good-save bonus.
        formula = "0";
      }
      if (formula == null) formula = "0";
      const total = RollPF.safeRollSync(formula, { level: this.level, hitDice: this.hitDice }).total;
      saveData.base = total;
      if (useFractional) {
        saveData.good = this.hitDice > 0 && saveFormulas[classType].goodSave === true && saveType === "high";
      }
    }

    // Prepare BAB (UI p. 11: Vigilante Avenger specialization overrides BAB to "high"; Stalker keeps "med")
    const babFormulas = useFractional ? pf1.config.classFractionalBABFormulas : pf1.config.classBABFormulas;
    const vigilanteSpec = resolveVigilanteSpecialization(this, this.parent?.actor);
    const effectiveBab = this.bab !== "custom" && vigilanteSpec
      ? getVigilanteBabRate(vigilanteSpec)
      : this.bab;
    this.effectiveBab = effectiveBab;

    let formula;
    if (effectiveBab === "custom") {
      formula = this.babFormula;
    }
    else if (this.hitDice > 0) {
      formula = babFormulas[effectiveBab];
    }
    else {
      formula = "0";
    }
    if (formula?.length) {
      this.babBase = RollPF.safeRollSync(formula, { level: this.level, hitDice: this.hitDice }).total;
    }
    else {
      this.babBase = 0;
    }
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Feed info back to actor
    // Unlinked actors sometimes call item prep when actor isn't prepped and they're lacking .system
    if (this.parent.actor?.system) this._registerOnActor();
  }

  /** @inheritDoc */
  _prepareChanges(changes) {
    super._prepareChanges(changes);

    if (!this.babBase) return;

    const id = "bab-base";
    changes.push(new pf1.models.components.MetaChange(
      {
        _id: id,
        value: this.babBase,
        target: "bab",
        // TODO: Force display to be human friendly fractional
        type: "untyped",
        builtIn: true,
      },
      {
        parent: this.parent,
      },
    ));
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
    const hpConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");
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
      bab: this.effectiveBab ?? this.bab,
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

  /* ----- Description ----- */

  /** @inheritDoc */
  getLabels(labels, options) {
    super.getLabels(labels, options);

    labels.subType = pf1.config.classTypes[this.subType];

    labels.bab = pf1.config.classBAB[this.effectiveBab ?? this.bab];
    labels.saves = {
      fort: pf1.config.classSavingThrows[this.savingThrows.fort.value],
      ref: pf1.config.classSavingThrows[this.savingThrows.ref.value],
      will: pf1.config.classSavingThrows[this.savingThrows.will.value],
    };

    if (this.subType !== "mythic") labels.hitDie = _loc("PF1.DieSize", { size: this.hd });

    labels.hasFCB = this.fc.hp > 0 || this.fc.skill > 0 || this.fc.alt > 0;

    // Remove labels that are meaningless for classes
    delete labels.activation;

    return labels;
  }

  /** @inheritDoc */
  async getDescription({
    chatcard = false,
    data = {},
    rollData,
    header = true,
    body = true,
    footer = true,
    isolated = false,
    placeholder = true,
    container = true,
  } = {}) {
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

    const footerContent = footer
      ? pf1.utils.handlebars.renderCachedTemplate("systems/pf1-next/templates/items/description/class-footer.hbs", {
          ...data,
          ...(await this._getDescriptionData({ rollData, isolated })),
          chatcard: chatcard === true,
        })
      : "";

    return bodyContent + footerContent;
  }

  /** @inheritDoc */
  async _getDescriptionData({ rollData, isolated = false } = {}) {
    const context = await super._getDescriptionData({ rollData, isolated });
    rollData ||= context.rollData;

    const isStartingClass = ["base", "npc"].includes(this.subType);

    // Hit Die / Health
    context.isMythic = this.subType === "mythic";
    if (context.isMythic) context.health = this.hd;
    else context.hitDie = _loc("PF1.DieSize", { size: this.hd });

    const actor = this.parent.actor;

    // Class skills
    const collator = pf1.utils.i18n.sortCollator;

    context.classSkills = [];
    for (const sklId of this.classSkills) {
      let label = actor?.getSkillInfo(sklId)?.fullName;
      if (!label) {
        const info = pf1.utils.packs.skills[sklId];
        if (!import.meta.env.DEV) {
          if (info?.extra) continue;
        }
        label = info?.fullName || sklId;
      }

      context.classSkills.push({
        id: sklId,
        label,
      });
    }

    const noLabelSkills = context.classSkills.filter((skl) => skl.id === skl.label);
    if (noLabelSkills.length) {
      const allSkills = pf1.utils.getSkills(actor);
      for (const skl of noLabelSkills) {
        if (skl.id in allSkills) {
          skl.label = allSkills[skl.id].fullName;
        }
      }
    }

    context.classSkills.sort((a, b) => collator.compare(a.label, b.label));

    // Wealth
    if (this.wealth && isStartingClass) {
      const minWealth = RollPF.safeRollSync(this.wealth, rollData, undefined, undefined, { minimize: true }).total;
      const maxWealth = RollPF.safeRollSync(this.wealth, rollData, undefined, undefined, { maximize: true }).total;
      context.wealth = {
        formula: this.wealth.replaceAll("*", "×").replaceAll("/", "÷"),
        min: minWealth,
        max: maxWealth,
        average: Math.floor((minWealth + maxWealth) / 2),
      };
    }

    // Alignment
    context.alignment = this.alignment;

    // Skills/Level
    context.skillsPerLevel = this.skillsPerLevel;

    // Weapons proficiencies
    context.weaponProficiencies = pf1.utils.i18n.join(this.weaponProf.names, "c", false);

    // Armor proficiencies
    context.armorProficiencies = pf1.utils.i18n.join(this.armorProf.names, "c", false);

    return context;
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
   * @param {"delete" | "update" | "create"} [options.event] - Relevant event
   */
  async _onLevelChange(curLevel = 0, newLevel = 0, { event } = {}) {
    const actor = this.parent.actor;
    if (!actor) return;

    if (curLevel === newLevel) return;

    // Add items associated to this class
    if (newLevel > curLevel) {
      await pf1.models.item.utils.level.addItems(this, actor, curLevel, newLevel, { associatedClass: this.tag });
    }
    // Remove items associated to this class
    else if (newLevel < curLevel) {
      await pf1.models.item.utils.level.removeItems(this, actor, newLevel, { event });
    }
  }
}
