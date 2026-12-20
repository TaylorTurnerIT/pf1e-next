import * as PF1CONST from "../../const.mjs";
import { RollPF } from "@dice/roll.mjs";
import { DamageRoll } from "@dice/damage-roll.mjs";

import { DocumentLikeModel } from "@models/abstract/document-like-model.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { DamagePartModel } from "@models/action/damage-part-model.mjs";
import { ExtraAttackModel } from "@models/action/extra-attack-model.mjs";

import { ReplaceableSourceMixin } from "@models/mixins/replaceable-source.mjs";

import { FormulaField } from "@datafields/formula-field.mjs";

/** @import { UseOptions } from "./action" */

/**
 * @typedef {import("@models/fields/factory/fields.d.ts").Activation} Activation
 */

/**
 * Action pseudo-document for item activation
 *
 * @hideconstructor
 */
export class Action extends ReplaceableSourceMixin(CompactingMixin(DocumentLikeModel)) {
  /**
   * Default image if the action has no image and it is not correctly linked to an item
   *
   * @category Document
   * @readonly
   */
  static FALLBACK_IMAGE = /** @type {const} */ ("systems/pf1-next/icons/skills/gray_04.jpg");

  /**
   * @category Document
   * @type {typeof Action.documentName}
   */
  get documentName() {
    return this.constructor.documentName;
  }

  /**
   * @category Document
   * @returns {typeof this.metadata.name}
   */
  static get documentName() {
    return this.metadata.name;
  }

  /**
   * Metadata mimicking Foundry documents
   *
   * Required by {@link pf1.applications.ActionSheet#_createDocumentIdLink}
   *
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    name: "Action",
    label: "PF1.Action.one",
  });

  /**
   * @override
   * @hidden
   */
  _configure(options) {
    super._configure(options);

    // Following prevent these definitions being lost on model reset()
    Object.defineProperties(this, {
      // Apps
      apps: {
        value: Object.create(null),
        writable: false,
        enumerable: false,
      },
      // Collection to preserve Conditional instances across resets
      // using #private for this causes datamodel initialization failures
      _conditionals: {
        value: new foundry.utils.Collection(),
        writable: false,
        enumerable: false,
      },
    });
  }

  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;
    const blankToNull = { nullable: true, blank: false };
    const optional = { required: false, initial: undefined };
    const optionalString = { ...optional, blank: true };

    return {
      ...super.defineSchema({ name: () => _loc("PF1.Action.one") }),
      img: new fields.FilePathField({ categories: ["IMAGE"], ...optional }),
      sort: new fields.NumberField({ integer: true }),
      description: new fields.HTMLField({ ...optional }),
      tag: new fields.StringField({ blank: false, nullable: true, ...optional }), // TODO: slug field
      ...pf1.models.fields.factory.activation(),
      duration: new fields.SchemaField(
        {
          value: new fields.StringField({ ...optionalString }),
          units: new fields.StringField({ ...optionalString }),
          dismiss: new fields.BooleanField({ ...optional }),
          concentration: new fields.BooleanField({ ...optional }),
        },
        { ...optional },
      ),
      // Refactor into just .target string?
      target: new fields.SchemaField(
        {
          value: new fields.StringField({ ...optionalString }),
        },
        { ...optional },
      ),
      range: new fields.SchemaField(
        {
          value: new fields.StringField({ ...optional, ...blankToNull }),
          units: new fields.StringField({ ...blankToNull }),
          maxIncrements: new fields.NumberField({ ...optional, integer: true, min: 1, nullable: false }),
          minValue: new fields.StringField({ ...optional, ...blankToNull }),
          minUnits: new fields.StringField({ ...optional, ...blankToNull }),
        },
        { ...optional },
      ),
      uses: new fields.SchemaField(
        {
          cost: new fields.StringField({ ...optionalString }),
          perAttack: new fields.BooleanField({ ...optional }),
          self: new fields.SchemaField(
            {
              value: new fields.NumberField({ ...optional, integer: true, min: 0, nullable: false }),
              maxFormula: new FormulaField(),
              per: new fields.StringField({ ...optionalString }),
            },
            { ...optional },
          ),
          spellPointCost: new FormulaField(),
        },
        { ...optional },
      ),
      // TODO: Swap to typedschemafield to support type specific data
      areaTemplate: new fields.SchemaField(
        {
          type: new fields.StringField({ ...optionalString }),
          size: new FormulaField(),
          expansion: new fields.StringField({ ...optionalString }),
          origin: new fields.SchemaField(
            {
              self: new fields.BooleanField({ ...optional }),
              center: new fields.BooleanField({ ...optional }),
            },
            { ...optional },
          ),
          count: new FormulaField(),
          color: new fields.ColorField({ ...optional }),
          texture: new fields.FilePathField({ categories: ["IMAGE", "VIDEO"], ...optional }),
        },
        { ...optional },
      ),
      bab: new FormulaField(),
      attackName: new fields.StringField({ ...optionalString }),
      actionType: new fields.StringField({ ...optional }), // pf1.config.itemActionTypes
      maneuverType: new fields.StringField({
        label: "PF1.CMB.Short",
        required: false,
        initial: undefined,
        blank: true,
      }),
      attackBonus: new FormulaField(),
      critConfirmBonus: new FormulaField(),
      damage: new fields.SchemaField(
        {
          parts: new fields.ArrayField(new fields.EmbeddedDataField(DamagePartModel), { ...optional }),
          critParts: new fields.ArrayField(new fields.EmbeddedDataField(DamagePartModel), { ...optional }),
          nonCritParts: new fields.ArrayField(new fields.EmbeddedDataField(DamagePartModel), { ...optional }),
        },
        { ...optional },
      ),
      extraAttacks: new fields.SchemaField(
        {
          type: new fields.StringField({ ...optionalString }), // pf1.config.extraAttacks
          manual: new fields.ArrayField(new fields.EmbeddedDataField(ExtraAttackModel), { ...optional }),
          formula: new fields.SchemaField(
            {
              count: new FormulaField(),
              bonus: new FormulaField(),
              label: new fields.StringField({ ...optionalString }),
            },
            { ...optional },
          ),
        },
        { ...optional },
      ),
      ability: new fields.SchemaField(
        {
          attack: new fields.StringField({ ...optionalString }), // ability key
          damage: new fields.StringField({ ...optionalString }), // ability key
          max: new fields.NumberField({ ...optional, integer: true, nullable: true }),
          damageMult: new fields.NumberField({ ...optional }),
          critRange: new fields.NumberField({ ...optional, nullable: true, min: 0, integer: true }), // null => 0
          critMult: new fields.NumberField({ ...optional, nullable: true, min: 2, integer: true }),
        },
        { ...optional },
      ),
      save: new fields.SchemaField(
        {
          dc: new FormulaField(),
          type: new fields.StringField({ ...optionalString }), // pf1.config.savingThrows
          description: new fields.StringField({ ...optional }),
          harmless: new fields.BooleanField({ ...optional }),
        },
        { ...optional },
      ),
      notes: new fields.SchemaField(
        {
          effect: new fields.ArrayField(new fields.StringField({ required: true }), { ...optional }),
          footer: new fields.ArrayField(new fields.StringField({ required: true }), { ...optional }),
        },
        { ...optional },
      ),
      soundEffect: new fields.FilePathField({ categories: ["AUDIO"], ...optional }),
      powerAttack: new fields.SchemaField(
        {
          multiplier: new fields.NumberField({ ...optional, min: 0, nullable: true }),
          damageBonus: new fields.NumberField({ ...optional, min: 0, integer: true }),
          critMultiplier: new fields.NumberField({ ...optional, min: 1, integer: true }),
        },
        { ...optional },
      ),
      naturalAttack: new fields.SchemaField(
        {
          primary: new fields.BooleanField({ ...optional }),
          secondary: new fields.SchemaField(
            {
              attackBonus: new FormulaField(),
              damageMult: new fields.NumberField({ ...optional, positive: true }),
            },
            { ...optional },
          ),
        },
        { ...optional },
      ),
      held: new fields.StringField({ ...optionalString }),
      nonlethal: new fields.BooleanField({ ...optional }),
      splash: new fields.BooleanField({ ...optional }),
      touch: new fields.BooleanField({ ...optional }),
      alwaysUsable: new fields.BooleanField({ ...optional }),
      ammo: new fields.SchemaField(
        {
          type: new fields.StringField({ ...optional }), // pf1.config.ammoTypes
          cost: new fields.NumberField({ ...optional, integer: true, min: 0 }),
          misfire: new fields.NumberField({ ...optional, integer: true, min: 0, nullable: true }),
        },
        { ...optional },
      ),
      effect: new fields.StringField({ ...optional }),
      area: new fields.StringField({ ...optionalString }),
      conditionals: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.models.components.Conditional), {
        ...optional,
      }),
      enh: new fields.SchemaField(
        {
          value: new fields.NumberField({ ...optional, integer: true, min: 0, nullable: true }),
        },
        { ...optional },
      ),
      material: new fields.SchemaField(
        {
          normal: new fields.SchemaField(
            {
              value: new fields.StringField(),
              custom: new fields.BooleanField({ ...optional }),
            },
            { ...optional },
          ),
          addon: new fields.SetField(new fields.StringField({ nullable: false, blank: false, required: true })),
          countAs: new fields.SetField(new fields.StringField({ nullable: false, blank: false, required: true })),
        },
        { ...optional },
      ),
      targets: new fields.SchemaField(
        {
          enabled: new fields.BooleanField({ ...optional }),
          disposition: new fields.StringField({ ...optional }),
          limit: new FormulaField(),
          spacing: new FormulaField(),
        },
        { ...optional },
      ),
      // Trinary alignments to allow inheriting from item and to explicitly disabling alignments
      alignments: new fields.SchemaField(
        {
          lawful: new fields.BooleanField({ ...optional, nullable: true }),
          chaotic: new fields.BooleanField({ ...optional, nullable: true }),
          good: new fields.BooleanField({ ...optional, nullable: true }),
          evil: new fields.BooleanField({ ...optional, nullable: true }),
        },
        { ...optional },
      ),
      flags: new fields.ObjectField({ ...optional }),
    };
  }

  /**
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    if (source.ammoType) {
      source.ammo ??= {};
      source.ammo.type ??= source.ammoType;
    }
    if (source.usesAmmo === false) {
      source.ammo ??= {};
      source.ammo.type ??= "none";
    }

    if (source.attackParts?.length) {
      const parts = source.attackParts;

      // Replace attack part tuples with objects
      if (parts.some((p) => Array.isArray(p))) {
        source.attackParts = parts.map((part) => (Array.isArray(part) ? { formula: part[0], name: part[1] } : part));
      }

      source.extraAttacks ??= {};
      source.extraAttacks.manual ??= source.attackParts;
    }

    if (source.formulaicAttacks) {
      source.extraAttacks ??= {};
      source.extraAttacks.formula ??= {};
      source.extraAttacks.formula.count = source.formulaicAttacks?.count?.formula;
      source.extraAttacks.formula.bonus = source.formulaicAttacks?.bonus?.formula;
      source.extraAttacks.formula.label = source.formulaicAttacks?.label;
    }

    source.activation ??= {};
    const act = foundry.data.operators.DataFieldOperator.get(source.activation);
    act.unchained ??= {};

    // Added with v?
    // .unchainedAction.activation to .activation.unchained
    const oldUnact = foundry.data.operators.DataFieldOperator.get(source.unchainedAction);
    if (oldUnact?.activation) {
      act.unchained = oldUnact.activation;
    }

    // Migrate invalid string activation cost to 1.
    if (typeof act.cost === "string") act.cost = 1;
    if (typeof act.unchained?.cost === "string") act.unchained.cost = 1;

    const enh = foundry.data.operators.DataFieldOperator.get(source.enh);
    if (enh !== undefined) {
      if (typeof enh !== "object") {
        source.enh = { value: enh ?? null };
      }
      // Set to null if disabled.
      if (enh.override === false) {
        enh.value = null;
      }
      // Reset odd values to null, too.
      else if (enh.value !== null && typeof enh.value !== "number") {
        enh.value = null;
      }
    }

    const uses = foundry.data.operators.DataFieldOperator.get(source.uses);
    if (uses) {
      if (uses.autoDeductCharges === false) {
        uses.cost = "0";
      }
      else if (uses.autoDeductCharges === true) {
        uses.cost = "1";
      }
    }

    // Added with v10
    source.area ||= source.spellArea;

    // Action duration
    // @since v10
    if (source.duration) {
      if (source.duration.units === "" && source.duration.value?.length) {
        source.duration.units = "spec";
      }

      if (source.duration.value === "instantaneous") {
        source.duration.value = "";
        source.duration.units = "inst";
      }
    }

    // @since v11
    if (source.spellEffect && !source.effect) source.effect = source.spellEffect;
    if (source.naturalAttack?.primaryAttack !== undefined && source.naturalAttack?.primary === undefined) {
      source.naturalAttack.primary = source.naturalAttack?.primaryAttack;
    }

    if (source.effectNotes && !source.notes?.effect?.length) {
      source.notes ??= {};
      source.notes.effect = source.effectNotes;
    }
    if (source.attackNotes && !source.notes?.footer?.length) {
      source.notes ??= {};
      source.notes.footer = source.attackNotes;
    }

    if (source.range?.units === "none") delete source.range.units;

    if (source.ability) {
      if (source.ability.critMult !== null && source.ability.critMult <= 2) {
        source.ability.critMult = 2;
      }
    }

    if (source.uses) {
      if (source.uses.autoDeductChargesCost !== undefined) {
        source.uses.cost ??= source.uses.autoDeductChargesCost;
      }
    }

    // @since PF1 v12
    if (Array.isArray(source.conditionals)) {
      const conditionals = {};
      for (const cond of source.conditionals) {
        cond._id = pf1.utils.internal.addWithUniqueId(conditionals, cond);
      }
      source.conditionals = conditionals;
    }

    // @since PF1 v12
    const omt = foundry.data.operators.DataFieldOperator.get(source.measureTemplate);
    if (omt) {
      source.areaTemplate ??= omt;
    }

    const at = foundry.data.operators.DataFieldOperator.get(source.areaTemplate);
    if (at) {
      // @since PF1 v10
      if (at) {
        at.color ||= at.customColor;
        at.texture ||= at.customTexture;
      }

      // @since PF1 v12
      if (at.area) {
        at.expansion ??= at.area;
      }

      switch (at.type) {
        case "ray":
          at.type = "line";
          break;
        case "rect":
          at.type = "rectangle";
          break;
      }
    }

    return super.migrateData(source, ...args);
  }

  /**
   * For supporting conditionals in fromUuid()
   *
   * Synced with Foundry v14.365
   *
   * @override
   * @hidden
   * @param {string} embeddedName
   * @param {string} id
   * @param {object} options
   * @returns {pf1.models.components.Conditional | void}
   */
  getEmbeddedDocument(embeddedName, id, options = {}) {
    let result;
    switch (embeddedName) {
      case pf1.models.components.Conditional.metadata.name:
        result = this.conditionals?.get(id);
        break;
    }

    if (options.strict) throw new Error(`${embeddedName} id [${id}] does not exist in ${this.uuid}`);

    return result;
  }

  /**
   * Default damage ability
   *
   * @internal
   * @type {string}
   */
  get _defaultDamageAbility() {
    // TODO: Finesse handling
    switch (this.actionType) {
      case "heal":
      case "other":
      case "rsak":
      case "msak":
      case "spellsave":
      case "save":
        return null;
      default:
        return "str";
    }
  }

  /**
   * Default attack ability
   *
   * @internal
   * @type {string}
   */
  get _defaultAttackAbility() {
    switch (this.actionType) {
      case "mwak":
      case "msak":
      case "mcman": {
        let abl = this.actor?.system.attributes?.attack?.meleeAbility || "str";
        if (this.actor?.changeFlags.has("weaponFinesse") && this.item.system.capabilities?.finesse) {
          const abilities = this.actor.system.abilities;
          const mod = abilities?.[abl]?.mod ?? 0;
          const dexMod = abilities?.dex?.mod ?? 0;
          if (dexMod > mod) abl = "dex";
        }
        return abl;
      }
      case "rwak":
      case "twak":
      case "rsak":
      case "rcman":
        return this.actor?.system.attributes?.attack?.rangedAbility || "dex";
    }
    return null;
  }

  /**
   * Data preparation
   *
   * @internal
   * @category Document
   */
  prepareData() {
    this.sort ??= 0;

    // Initialize data
    this.actionType ||= "other";
    this.activation.cost ??= 1;
    this.activation.unchained.cost ??= 1;
    this.duration ??= {};
    this.duration.units ||= "";
    this.duration.dismiss ??= false;
    this.duration.concentration ??= false;
    this.uses ??= {};
    this.uses.perAttack ??= false;
    this.uses.self ??= {};
    this.uses.self.value ??= 0;

    this.ability ??= {};
    this.ability.critRange ??= null;
    if (this.ability.critRange > 0) {
      // If crit range exists, crit mult Must be at least 2.
      this.ability.critMult ??= 2;
    }

    this.target ??= {};

    this.targets ??= {};
    this.targets.enabled ??= true;

    this.ability ??= {};
    this.ability.damageMult ??= 1;

    this.range ??= {};
    this.range.maxIncrements ||= 1;
    this.damage ??= {};
    this.damage.parts ??= [];
    this.damage.critParts ??= [];
    this.damage.nonCritParts ??= [];
    this.extraAttacks ??= {};
    this.save ??= {};
    this.save.harmless ??= false;
    this.notes ??= {};
    this.notes.effect ??= [];
    this.notes.footer ??= [];
    this.powerAttack ??= {};
    this.powerAttack.multiplier ??= null;
    this.powerAttack.damageBonus ??= 2;
    this.powerAttack.critMultiplier ??= 1;
    this.naturalAttack ??= {};
    this.naturalAttack.primary ??= true;
    this.naturalAttack.secondary ??= {};
    this.naturalAttack.secondary.damageMult ??= 0.5;
    this.nonlethal ??= false;
    this.splash ??= false;
    this.touch ??= false;
    this.ammo ??= {};
    this.ammo.misfire ??= null;
    this.enh ??= {};
    this.enh.value ??= null;
    this.material ??= {};
    this.material.normal ??= {};
    this.material.normal.custom ??= false;
    this.material.addon ??= new Set();
    this.material.countAs ??= new Set();
    this.alignments ??= {};
    this.alignments.lawful ??= null;
    this.alignments.chaotic ??= null;
    this.alignments.good ??= null;
    this.alignments.evil ??= null;
    this.flags ??= {};

    this.areaTemplate ??= {};
    if (this.areaTemplate.type) {
      this.areaTemplate.origin ??= {};
      this.areaTemplate.origin.self ??= false;
      this.areaTemplate.origin.center ??= false;

      // Line shape has no expansion
      if (this.areaTemplate.type === "line") {
        this.areaTemplate.expansion = "";
      }

      // Self originating circle is always centered
      if (this.areaTemplate.origin.self && this.areaTemplate.type === "circle") {
        this.areaTemplate.origin.center = true;
      }
    }

    const item = this.item;
    if (!item?.system) return; // Item has not been prepared yet

    this.held ||= item.system.held || "1h";

    // Default action type to other if undefined.
    // Optimally this would be in constructor only, but item action handling can cause that to be lost
    this.actionType ||= "other";

    this.img ||= item?.img || this.constructor.FALLBACK_IMAGE;

    this.tag ||= pf1.utils.createTag(this.name);

    // Override activation
    if (game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy")) {
      /** @type {Activation} */
      this.activation = this.activation.unchained;
    }

    this._prepareConditionals();

    // Prepare ammo
    const ammoType = this.ammo?.type;
    if (ammoType === "none") {
      this.ammo.type = null;
    }
    else {
      this.ammo.type = ammoType || item.system.ammo?.type || null;
    }

    if (this.ammo.type) this.ammo.cost ??= 1;
    else this.ammo.cost = 0; // Force zero if no type defined

    if (item.type === "spell") {
      // Early transform key ability reference to spellcasting ability
      // TODO: Support key ability via class-association
      const profile = item.system.getProfile()?.system;
      const keyAbility = profile?.ability;
      if (keyAbility) {
        if (this.ability?.damage === "_key") {
          this.ability.damage = keyAbility;
        }
        if (this.ability?.attack === "_key") {
          this.ability.attack = keyAbility;
        }
      }
    }

    if (this.ability?.damage === "_default") {
      this.ability.damage = this._defaultDamageAbility;
    }

    if (this.ability?.attack === "_default") {
      this.ability.attack = this._defaultAttackAbility;
    }

    // Remove enhancement bonus override, if wrong type
    if (this.enh?.value != null && !["weapon", "attack"].includes(item.type)) {
      this.enh.value = null;
    }

    // Initialize default damageMult if missing (for things that can't inherit it from item)
    if (!Number.isFinite(this.ability?.damageMult)) {
      let canHold = item.isPhysical || item.system.isQuasiPhysical || false;
      if (!this.hasAttack) canHold = false;
      if (canHold) {
        let held = this.held;
        if (held === "oh" && this.actor?.changeFlags.has("doubleSlice")) held = "1h";
        this.ability.damageMult ??= pf1.config.abilityDamageHeldMultipliers[held] ?? 1;
      }
      else {
        this.ability.damageMult = 1;
      }
    }
  }

  /**
   * Prepare data dependent on parent document readiness.
   *
   * @internal
   * @category Document
   */
  _prepareDependentData() {
    const rollData = this.getRollData();

    // Prepare max personal charges
    if (this.uses.self?.per) {
      const maxFormula = this.uses.self.per === "single" ? "1" : this.uses.self.maxFormula;
      const maxUses = RollPF.safeRollSync(maxFormula, rollData).total ?? 0;
      this.uses.self.max = maxUses;
    }

    this.#addShims();
  }

  #addShims() {
    if (this.uses) {
      Object.defineProperties(this.uses, {
        autoDeductChargesCost: {
          get() {
            foundry.utils.logCompatibilityWarning("uses.autoDeductChargesCost is deprecated in favor of uses.cost", {
              since: "PF1 v12",
              until: "PF1 v13",
            });
            return this.cost;
          },
          enumerable: false,
          configurable: true,
        },
      });
    }
  }

  /**
   * Normal material
   *
   * @remarks - Null if no material is configured in action or item.
   *
   * @type {string | null}
   */
  get normalMaterial() {
    return this.material.normal.value || this.item.normalMaterial || null;
  }

  /**
   * Addon materials
   *
   * @type {Set<string>}
   */
  get addonMaterial() {
    return new Set(this.material.addon.size ? this.material.addon : this.item.addonMaterial);
  }

  /**
   * Returns whether this action is a combat maneuver
   *
   * @type {boolean}
   */
  get isCombatManeuver() {
    return pf1.config.maneuverActionTypes.has(this.actionType);
  }

  /**
   * Creates an action.
   *
   * @category Document
   * @param {ActionData | ActionData[]} data - Data to initialize the action(s) with.
   * @param {object} context - An object containing update context information.
   * @param {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel>} [context.parent] - The parent entity to create the action within.
   * @throws {Error} - If the action has no parent
   * @returns {Promise<Action[]>} - The resulting actions
   */
  static async create(data, context = {}) {
    const { parent, ...updateContext } = context;
    if (!(parent instanceof Item)) throw new Error("Parent must be an Item instance");

    if (!Array.isArray(data)) data = [data];

    // Prepare new data
    data = data.map((dataObj) => new this(dataObj).toObject());

    // Find sorting position
    let sort = Math.max(0, ...parent.actions.map((a) => a.sort || 0));

    const createIds = new Set();

    for (const d of data) {
      // Ensure new actions are at the end
      if (typeof d.sort !== "number") {
        sort += CONST.SORT_INTEGER_DENSITY;
        d.sort = sort;
      }

      // Ensure unique ID
      d._id = pf1.utils.internal.getUniqueId(parent.actions, d._id, createIds);
      createIds.add(d._id);
    }

    // Update parent
    const updateData = {};
    for (const d of data) {
      updateData[d._id] = d;
    }

    await parent.update({ "system.actions": updateData }, updateContext);

    // Return resulting actions
    return data.map((o) => parent.actions.get(o._id));
  }

  /**
   * Parent item
   *
   * @category Document
   * @type {pf1.documents.ItemPF<pf1.models.item.abstract.ActionItemModel> | void}
   */
  get item() {
    return this.document;
  }

  /**
   * Parent actor of the parent item
   *
   * @category Document
   * @type {pf1.documents.ActorPF | void}
   */
  get actor() {
    return this.item?.actor;
  }

  /**
   * Can this action be used?
   *
   * Returns false if any known criteria for use limitation fails. Calls owning item's canUse functionality also.
   *
   * @see {@link pf1.documents.ItemPF.canUse}
   *
   * @type {boolean}
   */
  get canUse() {
    const item = this.item;
    if (!item.canUse) return false;

    if (this.isSelfCharged) {
      if ((this.uses.self?.value ?? 0) <= 0) return false;
    }

    if (item.isPhysical) {
      if (item.system.quantity <= 0) return false;
    }

    if (this.isCharged) {
      const cost = this.getChargeCostSync({ maximize: true })?.total ?? 0;
      const charges = item.charges;
      if (cost > 0) {
        if (cost > charges) return false;
      }
    }

    const ammo = this.ammo.type;
    if (ammo) {
      // Check if actor has any relevant ammo, regardless if they're set to default
      if (this.actor?.itemTypes.ammo.filter((i) => i.subType === ammo && i.system.quantity > 0).length === 0)
        return false;
    }

    return true;
  }

  /**
   * Includes attack roll?
   *
   * @type {boolean}
   */
  get hasAttack() {
    return pf1.config.attackActionTypes.has(this.actionType);
  }

  /**
   * Has potentially multiple attacks
   *
   * @type {boolean}
   */
  get hasMultiAttack() {
    if (!this.hasAttack) return false;
    const exAtk = this.extraAttacks ?? {};
    return exAtk.manual?.length > 0 || !!exAtk.type;
  }

  /**
   * Consumes charges on use?
   *
   * @type {boolean}
   */
  get autoDeductCharges() {
    return this.getChargeCostSync({ maximize: true })?.total > 0;
  }

  /**
   * Does parent item have charges?
   *
   * @type {boolean}
   */
  get isCharged() {
    return this.item.isCharged ?? false;
  }

  /**
   * Action has charges of its own?
   *
   * @type {boolean}
   */
  get isSelfCharged() {
    return !!this.uses?.self?.per;
  }

  /**
   * @param {object} [options] - Additional options to configure behavior.
   * @param {object} [options.rollData=null] - Pre-determined roll data to pass for determining the charge cost.
   * @param {boolean} [options.minimize=false]
   * @param {boolean} [options.maximize=false]
   * @param {boolean} [options.interactive=false]
   * @returns {Promise<Roll | null>} - Cost in charges for this action. Null if not charged.
   */
  async getChargeCost({ minimize = false, maximize = false, rollData = null, interactive = false } = {}) {
    if (!this.isCharged) return null;

    const isSpell = this.item.type === "spell";
    const isSpellpointSpell = isSpell && this.item.system.usesSpellPoints;

    let formula = isSpellpointSpell ? this.uses.spellPointCost : this.uses.cost;
    if (!formula) {
      formula = this.item.system.getDefaultChargeFormula();
    }
    else if (typeof formula !== "string") {
      console.warn(this.item.name, "action", this.name, "has invalid charge formula:", formula, this);
      formula = this.item.system.getDefaultChargeFormula();
    }

    rollData ??= this.getRollData();

    const roll = await RollPF.safeRoll(formula, rollData, undefined, undefined, {
      maximize,
      minimize,
      allowInteractive: interactive,
    });

    // Clamp single use
    if (this.item.system.isSingleUse) roll._total = Math.clamp(roll._total, -1, 1);

    return roll;
  }

  /**
   * @param {object} [options] - Additional options to configure behavior.
   * @param {object} [options.rollData=null] - Pre-determined roll data to pass for determining the charge cost.
   * @param {boolean} [options.minimize=false]
   * @param {boolean} [options.maximize=false]
   * @returns {RollPF | null} - Cost in charges for this action as roll instance. Null if not charged.
   */
  getChargeCostSync({ minimize = false, maximize = false, rollData = null } = {}) {
    if (!this.isCharged) return null;

    const isSpell = this.item.type === "spell";
    const isSpellpointSpell = isSpell && this.item.system.usesSpellPoints;

    let formula = isSpellpointSpell ? this.uses.spellPointCost : this.uses.cost;
    if (!formula) {
      formula = this.item.system.getDefaultChargeFormula();
    }
    else if (typeof formula !== "string") {
      console.warn(this.item.name, "action", this.name, "has invalid charge formula:", formula, this);
      formula = this.item.system.getDefaultChargeFormula();
    }

    rollData ??= this.getRollData();

    if (!maximize && !minimize) maximize = true; // Enforce maximization if neither is called in case this is a die
    const roll = RollPF.safeRollSync(formula, rollData, undefined, undefined, { maximize, minimize });

    // Clamp single use
    if (this.item.system.isSingleUse) roll._total = Math.clamp(roll._total, -1, 1);

    return roll;
  }

  /**
   * The action's first increment range (in system configured units)
   *
   * @type {number}
   */
  get rangeIncrement() {
    return this.getRange({ type: "single" });
  }

  /**
   * The action's exclusive minimum range.
   *
   * @type {number}
   */
  get minRange() {
    return this.getRange({ type: "min" });
  }

  /**
   * The action's maximum range (range multiplied by maximum range increments).
   *
   * @type {number}
   */
  get maxRange() {
    return this.getRange({ type: "max" });
  }

  /**
   * @param {object} [options] - Additional options to configure behavior.
   * @param {"single" | "min" | "max"} [options.type="single"] - What type of range to query. Either "single" (for a single range increment), "max" or "min".
   * @param {object} [options.rollData=null] - Specific roll data to pass.
   * @returns {number | null} The given range, in system configured units, or `null` if no range is applicable.
   */
  getRange({ type = "single", rollData = null } = {}) {
    const baseRange = this.range.units;
    const range = type === "min" ? this.range.minValue : this.range.value;
    let rangeType = type === "min" ? this.range.minUnits : baseRange;

    // Special case of ignoring min range for invalid range types
    if (type === "min" && !pf1.const.minRangeType.has(baseRange)) return 0;

    if (!rangeType) {
      if (type !== "min") return null;
      // Special handling for reach minimum range to account for natural reach when no explicit minimum range is defined
      if (baseRange === "reach") rangeType = "natural";
      else return 0;
    }

    rollData ??= this.getRollData();
    const singleIncrementRange = pf1.utils.calculateRange(range, rangeType, rollData)[0];

    if (type === "max") return singleIncrementRange * this.range.maxIncrements;

    return singleIncrementRange;
  }

  /**
   * @deprecated
   */
  get measureTemplate() {
    foundry.utils.logCompatibilityWarning("Action#measureTemplate is deprecated in favor of Action#areaTemplate", {
      since: "PF1 v12",
      until: "PF1 v13",
    });

    return this.areaTemplate;
  }

  /**
   * Has measured template?
   *
   * @type {boolean}
   */
  get hasTemplate() {
    const { type, size } = this.areaTemplate;
    return !!type && !!size;
  }

  /**
   * Does the action have target limits defined?
   *
   * @type {boolean}
   */
  get hasTargets() {
    return this.targets.enabled;
  }

  /**
   * Does the action implement a damage roll as part of its usage
   *
   * @type {boolean}
   */
  get hasDamage() {
    return this.damage.parts?.length > 0;
  }

  /**
   * Effective critical range when accounting for broken status and action type.
   *
   * Returns null when crit is not possible.
   *
   * @type {number | null}
   */
  get critRange() {
    if (this.ability?.critRange <= 0) return null;
    if (this.item.system.isBroken || this.isCombatManeuver) return 20;
    return this.ability?.critRange || 20;
  }

  /**
   * Misfire threshold
   *
   * @remarks - Zero if action does not misfire.
   *
   * @type {number}
   */
  get misfire() {
    const misfire = this.ammo?.misfire ?? null;
    if (Number.isFinite(misfire)) return misfire;
    return this.item.system.ammo?.misfire ?? 0;
  }

  /**
   * Get power attack, deadly aim or piranha strike multiplier.
   *
   * @param {object} [options] - Additional options
   * @param {object} [options.rollData=null] - Roll data instance
   * @param options.primary
   * @param options.held
   * @param options.damageMult
   * @param {"powerAttack" | "piranhaStrike" | "deadlyAim"} options.type
   * @returns {number} - Effective multiplier
   */
  getPowerAttackMult({ primary = true, held, damageMult, type } = {}) {
    let mult = this.powerAttack.multiplier;
    // Use defined override
    if (mult) return mult;

    held ||= this.held;

    if (!type) {
      // Determine type
      if (this.isRanged && !this.isCombatManeuver) {
        type = "deadlyAim";
      }
      else if (this.item.system.capabilities?.finesse && held !== "2h") {
        type = "piranhaStrike";
      }
      else {
        type = "powerAttack";
      }
    }

    // Power attack has specific interactions with two-handing not present with deadly aim and piranha strike
    const isPowerAttack = type === "powerAttack";

    // Determine default based on attack type and held option
    mult = 1;
    if (this.item.subType === "natural") {
      // Primary
      if (primary) {
        const ablDmgMult = damageMult ?? this.ability.damageMult ?? 1;
        // Primary attack gets +50% damage like with two-handing if ability score multiplier is 1.5x or higher
        if (isPowerAttack && ablDmgMult >= 1.5) mult = 1.5;
      }
      // Secondary
      else {
        mult = 0.5;
      }
    }
    else {
      if (isPowerAttack && held === "2h") mult = 1.5;
      else if (held === "oh") mult = 0.5;
    }

    return mult;
  }

  /**
   * Does the item have range defined.
   *
   * @type {boolean}
   */
  get hasRange() {
    return !!this.range?.units;
  }

  /**
   * Does the item provide an amount of healing instead of conventional damage?
   *
   * @returns {boolean}
   */
  get isHealing() {
    return this.actionType === "heal" && this.hasDamage;
  }

  get hasEffect() {
    return this.hasDamage || this.notes.effect.length > 0;
  }

  /**
   * Does the Item implement a saving throw as part of its usage
   *
   * @type {boolean}
   */
  get hasSave() {
    return !!this.save?.type;
  }

  /**
   * @param {object} [rollData] - Data to pass to the roll. If none is given, get new roll data.
   * @returns {number} The Difficulty Class for this action.
   */
  getDC(rollData = null) {
    rollData ??= this.getRollData();

    // Get conditional save DC bonus
    /** @type {number} */
    const dcBonus = rollData.dcBonus ?? 0;

    if (this.item.type === "spell") {
      /** @type {pf1.models.item.SpellModel} */
      const spell = this.item.system;

      const profile = spell.getProfile()?.system;
      if (profile) {
        /** @type {string} */
        let formula = profile.dc.formula;

        /** @type {object} - Item action "data" */
        const data = rollData.action;
        if (data.save.dc) formula += ` + ${data.save.dc}`;

        /** @type {number} */
        const dcSchoolBonus = rollData.magic?.school?.[spell.school]?.dc ?? 0;
        /** @type {number} */
        const universalDCBonus = rollData.magic?.school?.all?.dc ?? 0;

        return RollPF.safeRollSync(formula, rollData).total + dcBonus + dcSchoolBonus + universalDCBonus;
      }
      else {
        // Assume standard base formula for spells with minimum required abilty score
        /** @type {number} */
        const level = spell.level ?? 1;
        const minAbl = Math.floor(level / 2);
        return 10 + level + minAbl + dcBonus;
      }
    }
    else {
      const dcFormula = this.save.dc?.toString() || "0";
      const result = RollPF.safeRollSync(dcFormula, rollData).total + dcBonus;
      return result;
    }
  }

  /**
   * Effective enhancement bonus
   *
   * Action's enhancement override or what is inherited from item.
   *
   * @remarks
   * - Null if not enhanced.
   *
   * @type {number | null}
   */
  get enhancementBonus() {
    return this.enh?.value ?? this.item.system.enh ?? null;
  }

  /**
   * Is ranged rather than melee.
   *
   * @type {boolean}
   */
  get isRanged() {
    return pf1.config.rangedActionTypes.has(this.actionType);
  }

  /**
   * Is spell-like action
   *
   * @remarks
   * - Action type is set to melee/ranged spell attack or spell save.
   *
   * @type {boolean}
   */
  get isSpell() {
    return pf1.config.spellActionTypes.has(this.actionType);
  }

  /**
   * Is weapon or weapon-like action
   *
   * @type {boolean}
   */
  get isWeapon() {
    return pf1.config.weaponActionTypes.has(this.actionType);
  }

  /**
   * An array of changes affecting this action's damage
   *
   * @type {pf1.models.components.Change[]}
   */
  get damageSources() {
    // Build damage context
    const contexts = [pf1.const.actionTypeToContext[this.actionType] ?? "damage"];
    if (this.isRanged) contexts.push("rdamage");
    else contexts.push("mdamage");
    if (this.item.subType === "natural") contexts.push("ndamage");

    const changes = this.item.getContextChanges(contexts);
    return pf1.utils.changes.getHighestChanges(changes);
  }

  /**
   * All relevant Changes to the action's damage.
   *
   * @type {pf1.models.components.Change[]}
   */
  get allDamageSources() {
    const conds = this.conditionals
      .filter((c) => c.default)
      .filter((c) => c.modifiers.some((m) => m.target === "damage"));
    const rollData = this.getRollData();

    if (!rollData) return [];

    const modTypes = new Set(Object.keys(pf1.config.bonusTypes));

    // Turn relevant conditionals into structure accepted by getHighestChanges
    const fakeCondChanges = [];
    for (const c of conds) {
      for (const m of c.modifiers) {
        if (m.target !== "damage") continue;
        let roll;
        let isDeterministic;
        try {
          roll = new RollPF(m.formula, rollData);
          isDeterministic = roll.isDeterministic;
          if (isDeterministic) roll.evaluateSync();
        }
        catch (err) {
          // This is very noisy but needed to help track down the problem
          console.error(
            "Invalid conditional formula:",
            { formula: m.formula, conditional: c, action: this, item: this.item },
            "\n",
            err,
          );
        }
        const isValidModifierType = modTypes.has(m.type);
        fakeCondChanges.push({
          flavor: c.name,
          value: isDeterministic ? roll.total : m.formula,
          modifier: isValidModifierType ? m.type : "untyped", // Turn unrecognized types to untyped
          type: isValidModifierType ? undefined : m.type, // Preserve damage type if present
          formula: m.formula,
          // Extra data for use by other parts of the system
          isConditional: true,
          damageTypes: m.damageType?.size ? new Set(m.damageType) : null,
          source: m,
        });
      }
    }

    const allChanges = [...this.damageSources, ...fakeCondChanges];

    // Add enhancement bonus
    const enh = this.enhancementBonus;
    if (enh) {
      allChanges.push({
        flavor: _loc("PF1.Enhancement.Bonus"),
        value: enh,
        type: "enh",
        formula: enh.toString(),
        id: "enhancement",
      });
    }

    // Add special cases specific to the item
    // Broken
    if (this.item.system.isBroken) {
      allChanges.push({
        flavor: _loc("PF1.Broken"),
        value: -2,
        type: "untyped",
        formula: "-2",
      });
    }

    return pf1.utils.changes.getHighestChanges(allChanges);
  }

  /**
   * @internal
   * @param {object} [options]
   * @returns {object}
   */
  getRollData(options) {
    const item = this.item;
    const result = item?.getRollData({ ...options, cache: false }) ?? {};

    result.action = pf1.utils.deepClone(this);
    result.dc = this.hasSave ? this.getDC(result) : 0;

    if (item?.type === "spell") {
      // Add per school CL bonus
      // TODO: Move to item roll data generation?
      result.cl += result.magic?.school?.[item.system.school]?.cl ?? 0;
    }

    // Determine size bonus
    if (this.hasAttack) {
      /** @type {number} */
      const size = result.size || 4;
      result.sizeBonus = Object.values(this.isCombatManeuver ? pf1.config.sizeSpecialMods : pf1.config.sizeMods)[size];
    }

    // BAB override
    if (result.action.bab) {
      const bab = RollPF.safeRollSync(result.action.bab, result).total;
      foundry.utils.setProperty(result, "attributes.bab.total", bab || 0);
    }

    // Add @bab alias
    result.bab = result.attributes?.bab?.total || 0;

    const hookId = "pf1.rollData";
    pf1.utils.internal.callOldHook("pf1GetRollData", hookId, this, result);
    pf1.utils.internal.callHook(hookId, this, result);

    return result;
  }

  /**
   * Replace conditionals array with collection
   *
   * @internal
   * @category Document
   */
  _prepareConditionals() {
    const collection = this._conditionals;

    const existing = new Set(collection.keys());

    for (const [id, cond] of Object.entries(this.conditionals ?? {})) {
      /** @type {pf1.models.components.Conditional} */
      let conditional = collection.get(id);
      if (conditional && collection.has(id)) {
        conditional.replaceSource(cond);
      }
      else {
        conditional = new pf1.models.components.Conditional(cond.toObject(), { parent: this, strict: false });
        collection.set(id, conditional);
      }
      existing.delete(id);
    }

    // Remove lingering entries
    for (const id of existing) {
      collection.delete(id);
    }

    // Replace conditionals with collection
    /** @type {foundry.utils.Collection<string, pf1.models.components.Conditional>} */
    this.conditionals = collection;
  }

  /**
   * Delete this action
   *
   * @category Document
   * @returns {Promise<pf1.documents.ItemPF>} - Updated parent item document.
   */
  async delete() {
    // Preemptively close applications
    await Promise.all(Object.values(this.apps).map((app) => app.close({ pf1: { action: "delete" }, submit: false, force: true })));

    const updateData = { "system.actions": { [this.id]: _del } };

    // Delete action
    return this.item.update(updateData, { pf1: { action: "deleteAction", actionId: this.id } });
  }

  /**
   * Update the action
   *
   * TODO: BROKEN
   *
   * @param {object} changes - Update data
   * @param {object} context - Update context
   * @returns {ReturnType<pf1.documents.ItemPF["update"]>}
   */
  async update(changes, context = {}) {
    changes = foundry.utils.expandObject(changes);

    // Reset image if it's the same as parent item, allowing inheritance.
    if (changes.img?.length && changes.img === this.item?.img) changes.img = "";

    const diff = this.updateSource(changes, { dryRun: true });
    delete diff._id; // Prevent ID drift
    if (foundry.utils.isEmpty(diff)) return;

    const updateData = { system: { actions: { [this.id]: diff } } };
    context.pf1 = { action: "updateAction", actionId: this.id };
    return this.item.update(updateData, context);
  }

  /* --- Chat Data Generation --- */

  /**
   * Generates {@link ChatData} for this action's parent item, but with this action's data,
   * regardless of whether it is the first action or not.
   *
   * @see {@link pf1.documents.ItemPF.getChatData}
   *
   * @deprecated - With no replacement. To be removed with PF1 v13.
   * @category Deprecated
   * @param {object} [options] - Options passed to {@link pf1.documents.ItemPF.getChatData} affecting the chat data
   * @returns {Promise<ChatData>} Chat data for this action's parent and this action
   */
  async getChatData(options = {}) {
    foundry.utils.logCompatibilityWarning("Action#getChatData() is deprecated with no direct replacement.", {
      since: "PF1 v12",
      until: "PF1 v13",
    });
    return this.item.system.getChatData?.({ ...options, actionId: this.id }) ?? {};
  }

  /**
   * Returns labels related to this particular action
   *
   * @param {object} [options]
   * @param {object} [options.rollData] - Pre-determined roll data. If not provided, finds the action's own roll data.
   * @param {boolean} [options.isolated] - Are these labels generated for isolated information (that is, need more details)
   * @returns {Record<string, string>} This action's labels
   */
  getLabels({ rollData, isolated = false } = {}) {
    const labels = {};
    rollData ??= this.getRollData();

    const hasActor = !!this.actor;

    if (this.effect) labels.effect = this.effect;

    // Activation method
    if (this.activation) {
      /** @type {Activation | undefined} */
      const activation = this.activation;
      if (activation) {
        labels.activation = pf1.utils.chat.parseActivationLabel(activation);
      }
    }

    if (!labels.activation) labels.isPassive = true;

    // Duration
    // Set duration label
    const duration = this.duration;
    switch (duration?.units) {
      case "spec":
        labels.duration = duration.value;
        break;
      case "seeText":
      case "inst":
      case "perm":
        labels.duration = pf1.config.timePeriods[duration.units];
        break;
      case "turn": {
        const unit = pf1.config.timePeriods[duration.units];
        labels.duration = _loc("PF1.Time.Format", { value: 1, unit });
        break;
      }
      case "round":
      case "minute":
      case "hour":
      case "day":
      case "week":
      case "month":
      case "year":
        if (duration.value) {
          const unit = pf1.config.timePeriods[duration.units];
          labels.durationFormula = duration.value;
          labels.variableDuration = /@\w/.test(duration.value);
          let roll, value;
          try {
            roll = new RollPF(duration.value, rollData);
            // Outside of actor
            if (isolated) {
              const _rollData = foundry.utils.deepClone(rollData);
              const minroll = new RollPF(duration.value, _rollData);
              minroll.evaluateSync({ minimize: true });
              // Spoof level 20
              _rollData.cl = 20;
              foundry.utils.setProperty(_rollData, "attributes.hd.total", 20);
              foundry.utils.setProperty(_rollData, "attributes.bab.total", 20);
              _rollData.bab = 20;
              foundry.utils.setProperty(_rollData, "class.level", 20);
              const maxroll = new RollPF(duration.value, _rollData);
              maxroll.evaluateSync({ maximize: true });
              if (minroll.total === maxroll.total) value = String(minroll.total);
              else value = `${minroll.total} - ${maxroll.total}`;
            }
            // On actor
            else {
              if (roll.isDeterministic) {
                roll.evaluateSync();
                value = roll.total;
              }
              else {
                let formula = pf1.utils.formula.unflair(duration.value || "0");
                formula = RollPF.replaceFormulaData(formula || "0", rollData);
                value = pf1.utils.formula.compress(pf1.utils.formula.simplify(formula));
              }
            }

            labels.duration = _loc("PF1.Time.Format", { value, unit });
          }
          catch (err) {
            console.error(
              "Error in duration formula:",
              { formula: duration.value, rollData, roll },
              roll?.err ?? err,
              this,
            );
          }
        }
        break;
    }

    // Dismissable, but only if special duration isn't used
    // TODO: Better i18n support
    if (labels.duration && duration.units !== "spec") {
      if (duration.dismiss) labels.duration += " " + _loc("PF1.DismissableMark");
      if (duration.concentration)
        labels.duration = _loc("PF1.ConcentationDuration", { duration: labels.duration });
    }

    // Harmless
    const harmless = this.save?.harmless ?? false;
    if (harmless) labels.harmless = _loc("PF1.Yes").toLowerCase();

    // Set DC and SR
    if (this.range?.units !== "personal") labels.useDCandSR = true;

    // Difficulty Class
    if (this.hasSave) {
      /** @type {number} */
      const totalDC = rollData.dc + (rollData.dcBonus ?? 0);
      labels.save = _loc("PF1.DC.Threshold", { threshold: totalDC });
      labels.saveDC = totalDC;
      labels.saveType = this.save.description || pf1.config.savingThrows[this.save.type]?.label;
    }
    else {
      labels.saveType = _loc("PF1.No").toLocaleLowerCase();
    }

    // Range
    if (this.hasRange) {
      const rangeUnit = this.range.units;
      const rangeValue = this.range.value;
      /** @type {string} */
      const rangeLabel = pf1.config.distanceUnits[rangeUnit];
      labels.range = rangeLabel;
      switch (rangeUnit) {
        case "spec":
          labels.range = rangeValue || labels.range;
          break;
        // Implicit ranges
        case "personal":
        case "touch":
        case "melee":
        case "reach":
        case "unlimited":
        case "seeText":
          // Display as is
          break;
        // Explicit and spell ranges
        case "ft":
        case "mi":
        case "close":
        case "medium":
        case "long": {
          const range = this.getRange({ type: "single", rollData });
          // Ranges with explicit formulas
          const isMetric = pf1.settings.distance.metric;
          // getRange() gives only feet or meters
          const [d, u] = pf1.utils.simplifyRange(range, isMetric ? "m" : "ft");
          labels.range = _loc("PF1.Range.Format", {
            distance: new Intl.NumberFormat(undefined).format(d),
            units: pf1.config.measureUnitsShort[u],
          });

          // Spell ranges also include their label
          if (["close", "medium", "long"].includes(rangeUnit)) {
            labels.range += ` (${rangeLabel})`;
          }
          break;
        }
      }

      // Special formatting when no actor present
      if (!hasActor) {
        const isMetric = pf1.settings.distance.metric;
        switch (rangeUnit) {
          case "close":
            labels.range = `${rangeLabel} (${_loc(
              isMetric ? "PF1.SpellRange.Metric.short" : "PF1.SpellRange.short",
            )})`;
            break;
          case "medium":
            labels.range = `${rangeLabel} (${_loc(
              isMetric ? "PF1.SpellRange.Metric.medium" : "PF1.SpellRange.medium",
            )})`;
            break;
          case "long":
            labels.range = `${rangeLabel} (${_loc(
              isMetric ? "PF1.SpellRange.Metric.long" : "PF1.SpellRange.long",
            )})`;
            break;
        }
      }
    }

    // Targets
    labels.targets = this.target?.value;

    // Set area label
    labels.area = this.area;

    // Action type
    labels.actionType = pf1.config.itemActionTypes[this.actionType];

    return labels;
  }

  // -----------------------------------------------------------------------

  /**
   * Get all appropriate context changes for attack rolls.
   *
   * @see {@link pf1.documents.ItemPF.getContextChanges}
   * @returns {ReturnType<pf1.documents.ItemPF["getContextChanges"]>}
   */
  get attackSources() {
    const contexts = ["~attackCore"];
    if (this.isCombatManeuver) {
      contexts.push("cmb");
      if (this.maneuverType) contexts.push(`cmb.${this.maneuverType}`);
    }
    if (this.isRanged) contexts.push("rattack");
    else contexts.push("mattack");

    // TODO: Query from item itself
    const isNatural = this.item.subType === "natural";
    if (isNatural) contexts.push("nattack");

    switch (this.actionType) {
      case "twak":
        contexts.push("tattack");
        if (!isNatural) contexts.push("wattack");
        break;
      case "mwak":
      case "rwak":
        if (!isNatural) contexts.push("wattack");
        break;
      case "msak":
      case "rsak":
        contexts.push("sattack");
        break;
    }

    return this.item.getContextChanges(contexts);
  }

  /**
   * Place an attack roll using an item (weapon, feat, spell, or equipment)
   *
   * @param {object} [options] - Options
   * @param {object} [options.data] - Roll data
   * @param {Array<string>} [options.extraParts] - Additional attack parts
   * @param {string} [options.bonus] - Additional attack bonus
   * @param {boolean} [options.primary=true] - Treat as primary natural attack
   * @param {pf1.models.components.Change[]} [options.extraChanges] - Additional changes
   * @param {pf1.components.ActionUseData} [options.shared] - Shared action data.
   * @returns {Promise<D20RollPF>}
   */
  async rollAttack({ data = null, extraParts = [], extraChanges = [], bonus = null, primary = true, ...options } = {}) {
    const rollData = data ?? this.getRollData();
    /** @type {object} - Item "data" */
    const itemData = rollData.item;
    /** @type {object} - Action "data" */
    const actionData = rollData.action;

    const config = {};

    itemData.primaryAttack = primary;

    // Add misc bonuses/penalties
    itemData.proficiencyPenalty = -4;

    // Determine ability score modifier
    /** @type {string} */
    const abl = actionData.ability.attack;

    // Define Roll parts
    const parts = [];

    // Add size bonus
    if (rollData.sizeBonus !== 0) parts.push(`@sizeBonus[${_loc("PF1.Size")}]`);

    /** @type {object} - Ability "data" */
    const ability = rollData.abilities?.[abl];
    // Add ability modifier
    if (ability && ability?.mod !== 0) {
      parts.push(`@abilities.${abl}.mod[${pf1.config.abilities[abl]}]`);
    }

    // Get relevant changes
    const changes = this.attackSources;
    changes.push(...extraChanges);

    // Add masterwork bonus to changes (if applicable)
    if (["mwak", "rwak", "twak", "mcman", "rcman"].includes(this.actionType) && this.item.system.masterwork) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: "1",
          operator: "add",
          target: "attack",
          type: "enh",
          value: 1,
          flavor: _loc("PF1.Masterwork"),
        }),
      );
    }

    /** @type {pf1.components.ActionUseData} */
    const shared = options.shared ?? {};

    // Add enhancement bonus to changes
    let enh = (shared.overrides.enhancement ?? shared.baseline.enhancement);
    const condEnhBonus = shared.conditionalPartsCommon.enhancement?.reduce((a, b) => a + b, 0) ?? 0;
    enh += condEnhBonus;

    if (enh > 0) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: String(enh),
          operator: "add",
          target: "attack",
          type: "enh",
          value: enh,
          flavor: _loc("PF1.Enhancement.Bonus"),
        }),
      );
    }

    // Add bonus parts
    parts.push(...extraParts);

    // Add attack bonus (if non-zero)
    if (actionData.attackBonus?.length > 0 && actionData.attackBonus !== "0") {
      parts.push(actionData.attackBonus);
    }

    // Add proficiency penalty
    try {
      config.proficient = this.item.system.getProficiency(true);
    }
    catch {
      // Treat as proficient if there's proficiency incompatibility.
      config.proficient = true;
    }

    // Add secondary natural attack penalty
    const isNatural = this.item.subType === "natural";
    const isNaturalSecondary = isNatural && primary === false;
    config.secondaryPenalty = isNaturalSecondary ? pf1.config.naturalAttacks.secondary.penalty : "0";

    // Add bonus
    rollData.bonus = 0;
    if (bonus) {
      // TODO: Do not pre-roll
      const roll = await RollPF.safeRoll(bonus, rollData);
      rollData.bonus = roll.total;
    }

    // Options for D20RollPF
    const rollOptions = {
      critical: this.critRange,
    };

    if (this.ammo.type && this.ammo.cost > 0) {
      const misfire = this.misfire;
      if (misfire > 0) rollOptions.misfire = misfire;
    }

    // call pre attack hook before changes are filtered and before specific [parts] from config and roll data are created
    pf1.utils.internal.callOldHook("pf1PreAttackRoll", "", false, this, config, rollData, rollOptions, parts, changes);
    Hooks.callAll("pf1.action.attack.configure", this, config, rollOptions, { rollData, parts, changes, options });

    const filteredChanges = changes.filter((c) => {
      if (actionData.bab && c._id === "_bab") return false;
      // BUG: Potentially alters the actor which should not be desirable here.
      // Should at minimum force reset the actor after action handling to clear out these modifications
      c.applyChange(this.actor);
      return c.operator !== "set";
    });

    // Skip the actor's _bab above so it isn't counted alongside the action's BAB override.
    // use the action's already-calculated rollData.bab value
    if (actionData.bab) {
      filteredChanges.push(
        new pf1.models.components.MetaChange({
          formula: String(rollData.bab),
          operator: "add",
          target: "~attackCore",
          type: "untyped",
          value: rollData.bab,
          flavor: _loc("PF1.BAB.Label"),
          builtIn: true,
        }),
      );
    }

    // Get attack bonus
    const highest = pf1.utils.changes.getHighestChanges(filteredChanges);

    for (const c of highest) {
      const value = c.value;
      if (value === 0) continue;
      parts.push(`${value}[${RollPF.cleanFlavor(c.flavor)}]`);
    }

    // Convert config to roll part
    // intentionally matching "0" and ""
    if (config.secondaryPenalty != 0) {
      const terms = RollPF.parse(config.secondaryPenalty);
      if (terms.length > 1) config.secondaryPenalty = `(${config.secondaryPenalty})`;
      parts.push(`${config.secondaryPenalty}[${_loc("PF1.NaturalAttack.Secondary")}]`);
    }

    // intentionally matching "0" and ""
    if (rollData.bonus != 0) {
      parts.push(`@bonus[${_loc("PF1.SituationalBonus")}]`);
    }

    if (!config.proficient) {
      parts.push(`@item.proficiencyPenalty[${_loc("PF1.Proficiency.Penalty")}]`);
    }

    const roll = new pf1.dice.D20RollPF(
      [shared.config.dice || pf1.dice.D20RollPF.STANDARD_ROLL, ...parts.filter((p) => !!p)].join("+"),
      rollData,
      rollOptions,
    );

    try {
      await roll.evaluate();
    }
    catch (err) {
      throw new Error(`Attack roll evaluation failed:\n${roll.formula}\n`, { cause: err });
    }

    // Cleanup roll data that was altered here.
    delete rollData.bonus;

    pf1.utils.internal.callOldHook("pf1AttackRoll", "pf1.action.attack", false, this, roll, config);
    Hooks.callAll("pf1.action.attack", this, roll, config, options);

    return roll;
  }

  /**
   * Roll damage for an action.
   *
   * @param {object} [options] - Options configuring the damage roll
   * @param {object | null} [options.data=null] - rollData to be used
   * @param {boolean} [options.critical=false] - Whether to roll critical damage
   * @param {string[]} [options.extraParts] - Additional strings added to the roll formula
   * @param {object} [options.conditionalParts=[]] - Conditional data sets
   * @param {boolean} [options.primaryAttack] - Whether this is the primary attack
   * @param {pf1.components.ActionUseData} options.shared
   * @returns {Promise<DamageRoll[]>} Created damage rolls, one roll per damage part
   */
  async rollDamage({
    data = null,
    critical = false,
    extraParts = [],
    conditionalParts = {},
    primaryAttack = true,
    ...options
  } = {}) {
    if (!this.hasDamage) {
      throw new Error("You may not make a Damage Roll with this Action.");
    }

    const rollData = data ?? this.getRollData();
    /** @type {object} - Item "data" */
    const itemData = rollData.item;
    /** @type {pf1.models.components.ActionData} - Action "data" */
    const actionData = rollData.action;

    const isNatural = this.item.subType === "natural";

    // Determine critical multiplier
    rollData.critMult = 1;
    if (critical) rollData.critMult = actionData.ability.critMult;
    // Determine ability multiplier
    if (rollData.ablMult == null) {
      /** @type {string} */
      const held = actionData?.held || itemData?.held || "1h";
      rollData.ablMult
        = actionData?.ability.damageMult ?? (isNatural ? null : pf1.config.abilityDamageHeldMultipliers[held]) ?? 1;
    }

    // Define Roll parts
    const parts = [];
    const addParts = (property, type) => {
      parts.push(
        ...(this.damage[property]?.map((damage) => ({
          base: damage.formula,
          extra: [],
          damageType: damage.types,
          type,
        })) ?? []),
      );

      // add typed conditionals
      const cparts = conditionalParts[`damage.${type}`];
      if (cparts) {
        for (const p of cparts) {
          const [base, damageType, isExtra] = p;
          isExtra ? parts[0].extra.push(base) : parts.push({ base, extra: [], damageType, type });
        }
      }
    };

    addParts("parts", "normal");
    if (critical) addParts("critParts", "crit");
    else addParts("nonCritParts", "nonCrit");

    /**
     * Initialize changes to empty array so mods can still add changes for healing "attacks" via the pre-roll hook below
     *
     * @type {pf1.models.components.Change[]}
     */
    let changes = [];
    if (!this.isHealing) {
      // Gather changes
      changes = this.damageSources;

      /** @type {pf1.components.ActionUseData} */
      const shared = options.shared ?? {};

      // Add enhancement bonus to changes
      let enh = (shared.overrides.enhancement ?? shared.baseline.enhancement);
      const condEnhBonus = shared.conditionalPartsCommon.enhancement?.reduce((a, b) => a + b, 0) ?? 0;
      enh += condEnhBonus;

      if (enh > 0) {
        changes.push(
          new pf1.models.components.MetaChange({
            formula: String(enh),
            operator: "add",
            target: "damage",
            type: "enh",
            value: enh,
            flavor: _loc("PF1.Enhancement.Bonus"),
          }),
        );
      }

      // Add broken penalty
      if (this.item.system.isBroken) {
        const label = _loc("PF1.Broken");
        parts[0].extra.push(`-2[${label}]`);
      }
    }

    // call pre damage hook before changes are filtered and before specific [parts] from roll data are created
    pf1.utils.internal.callOldHook("pf1PreDamageRoll", "pf1.action.damage.configure", false, this, rollData, parts, changes);
    Hooks.callAll("pf1.action.damage.configure", this, options, { rollData, parts, changes });

    // Get damage bonus
    for (const c of pf1.utils.changes.getHighestChanges(
      changes.filter((c) => {
        // BUG: Potentially alters the actor which should not be desirable here.
        // Should at minimum force reset the actor after action handling to clear out these modifications
        c.applyChange(this.actor);
        return c.operator !== "set";
      }),
    )) {
      let value = c.value;
      // Put in parenthesis if there's a chance it is more complex
      if (/[\s+-?:]/.test(value)) value = `(${value})`;
      parts[0].extra.push(`${value}[${pf1.utils.formula.safeFlair(c.flavor)}]`);
    }

    // Determine ability score modifier
    /** @type {string} */
    const abl = actionData.ability.damage;
    /** @type {object} - Ability "data" */
    const ability = rollData.abilities?.[abl];
    if (ability) {
      // Determine ability score bonus
      /** @type {number} */
      const max = actionData.ability?.max ?? Infinity;
      if (ability.mod < 0) rollData.ablDamage = Math.min(max, ability.mod);
      else rollData.ablDamage = Math.floor(Math.min(max, ability.mod) * rollData.ablMult);

      // Determine ability score label
      /** @type {string} */
      const ablLabel = pf1.config.abilities[abl];

      // Add ability score
      parts[0].extra.push(`@ablDamage[${ablLabel}]`);
    }

    // Ensure previous data does not infect things here
    delete rollData.previous;
    delete rollData.base;

    // Create roll
    const rolls = [];
    for (const [aIndex, part] of parts.entries()) {
      let rollParts = [];
      if (aIndex === 0) rollParts = [...part.extra, ...extraParts];
      const formula = [part.base, ...rollParts].join(" + ");
      // Skip empty formulas instead of erroring on them
      // intentionally matching "0" and ""
      if (formula == 0) continue;
      let roll;
      const damageOpts = {
        damageType: part.damageType,
        type: part.type,
        attack: aIndex,
      };
      try {
        // PF1e CRB p. 130: Maximize/Empower apply to base spell damage, not extra critical hit bonus dice (`!critical`).
        const mmMeta = rollData.pf1NextMetamagic ?? options.shared?.config?.pf1NextMetamagic;
        const mmKeys = !critical && this.item?.type === "spell" && Array.isArray(mmMeta?.appliedMetamagicKeys)
          ? mmMeta.appliedMetamagicKeys
          : [];
        const hasEmpower = mmKeys.includes("empower spell");
        const hasMaximize = mmKeys.includes("maximize spell");
        if (hasMaximize && hasEmpower) {
          // PF1e CRB p. 130: Empowered + Maximized = maximized base result + half normally rolled result
          const maxRoll = await new DamageRoll(formula, rollData, damageOpts).evaluate({ maximize: true });
          const combinedFormula = `${maxRoll.total}[Maximize] + floor((${formula}) * 0.5)[Empower]`;
          roll = await new DamageRoll(combinedFormula, rollData, damageOpts).evaluate();
        }
        else if (hasMaximize) {
          roll = await new DamageRoll(formula, rollData, damageOpts).evaluate({ maximize: true });
        }
        else if (hasEmpower) {
          // PF1e CRB p. 122 & FAQ 2013: Empower increases all variable numeric effects by 50%
          roll = await new DamageRoll(`floor((${formula}) * 1.5)`, rollData, damageOpts).evaluate();
        }
        else {
          roll = await new DamageRoll(formula, rollData, damageOpts).evaluate();
        }
        // Add to result
        rolls.push(roll);
      }
      catch (err) {
        console.error("Error with damage formula:", formula, this);
        throw err;
      }

      const firstDie = roll.dice[0];

      // Add first normal damage instance as @base damage data in roll data
      if (aIndex === 0 && !critical) {
        rollData.base = {
          total: roll.total,
          dice: firstDie?.expression,
          die: { size: firstDie?.faces, count: firstDie?.number },
        };
      }

      // Store some details as @previous
      rollData.previous = {
        total: roll.total,
        dice: firstDie?.expression,
        die: { size: firstDie?.faces, count: firstDie?.number },
      };
    }

    return rolls;
  }

  /**
   * Generates a list of targets this modifier can have.
   *
   * @returns {Record<string, string>} Target ID to label mapping.
   */
  getConditionalTargets() {
    const hasAttack = this.hasAttack,
      hasDamage = this.hasDamage,
      hasSave = this.hasSave;

    /** @type {Array<ConditionalTargetEntry>} */
    const results = [
      { id: "attack", sort: 1_000, label: pf1.config.conditionalTargets.attack._label, disabled: !hasAttack },
      {
        id: "critMult",
        sort: 2_000,
        label: pf1.config.conditionalTargets.critMult._label,
        disabled: !hasAttack,
        simple: true,
      },
      { id: "damage", sort: 3_000, label: pf1.config.conditionalTargets.damage._label, disabled: !hasDamage },
      {
        id: "enhancement",
        sort: 4_000,
        label: pf1.config.conditionalTargets.enhancement._label,
        disabled: !hasAttack || !hasDamage,
        simple: true,
      },
      { id: "size", sort: 5_000, label: pf1.config.conditionalTargets.size._label, disabled: !hasDamage, simple: true },
      { id: "dc", sort: 6_000, label: _loc("PF1.DC.Abbr"), disabled: !hasSave, simple: true },
      {
        id: "effect",
        sort: 7_000,
        label: pf1.config.conditionalTargets.effect._label,
        choices: {},
        /** @type {boolean} */
        get disabled() {
          return foundry.utils.isEmpty(this.choices);
        },
      },
      {
        id: "misc",
        sort: 8_000,
        label: pf1.config.conditionalTargets.misc._label,
        choices: {},
        /** @type {boolean} */
        get disabled() {
          return foundry.utils.isEmpty(this.choices);
        },
      },
      {
        id: "charges",
        sort: 9_000,
        label: _loc("PF1.Charge.Cost"),
        disabled: !this.isCharged,
        simple: true,
      },
    ];

    // Add additional item-specific targets
    this.item.system.getConditionalTargets?.(results);

    // Fill in sub-targets
    for (const entry of results) {
      this.getConditionalSubTargets(entry);
    }

    // Convert results into its final form
    /** @type {Record<string, ConditionalTargetEntry>} */
    const result = {};
    for (const entry of results.sort((a, b) => a.sort - b.sort)) {
      if (entry.disabled) continue;
      if (!entry.simple && foundry.utils.isEmpty(entry.choices)) continue;
      result[entry.id] = entry;
    }

    return result;
  }

  /**
   * Generates lists of conditional sub-targets this action can have.
   *
   * @param {ConditionalTargetEntry} entry - The target entry
   * @returns {ConditionalTargetEntry} - Same as the target entry parameter with added info.
   */
  getConditionalSubTargets(entry) {
    entry.choices ??= {};

    /** @type {string} */
    const targetId = entry.id;

    // Add static targets
    /** @type {object} */
    const subTargets = pf1.config.conditionalTargets[targetId];
    if (subTargets) {
      for (const [key, label] of Object.entries(subTargets)) {
        if (!key.startsWith("_") && !key.startsWith("~")) entry.choices[key] = label;
      }
    }

    switch (targetId) {
      // Add subtargets depending on attacks
      case "attack":
      case "damage":
        // Add specific attacks
        if (this.hasAttack) {
          const attacks = this.getAttacks();
          let attackCount = attacks.length;
          attackCount += 1; // Haste possibility
          if (this.actor?.changeFlags.has("rapidShot")) attackCount += 1;

          const label = _loc("PF1.Attack.one");
          for (let index = 0; index < attackCount; index++) {
            entry.choices[`attack_${index}`] = `${label} #${index + 1}`;
          }
          const manualRows = this.extraAttacks?.manual;
          for (const { label, manualIndex } of attacks) {
            if (manualIndex !== null && manualRows?.[manualIndex]?.name) {
              entry.choices[`manualAttack_${manualIndex}`] = label;
            }
          }
        }
        else {
          delete entry.choices.rapidShotDamage;
        }
        break;
    }

    this.item.system.getConditionalSubTargets?.(entry);

    return entry;
  }

  /**
   * Generates lists of conditional modifier bonus types applicable to a formula.
   *
   * @param {string} target - The target key as defined in {@link pf1.config.conditionTargets}.
   * @returns {Record<string, string>} A list of bonus types.
   */
  getConditionalModifierTypes(target) {
    const result = {};
    if (target === "attack" || target === "damage") {
      // Add types from pf1.config.bonusTypes
      for (const [k, v] of Object.entries(pf1.config.bonusTypes)) {
        result[k] = v;
      }
    }
    if (target === "damage") {
      for (const damageType of pf1.registry.damageTypes) {
        result[damageType.id] = damageType.name;
      }
    }
    return result;
  }

  /**
   * Generates a list of critical applications for a given formula target.
   *
   * @param {string} target - The target key as defined in {@link pf1.config.conditionalTargets}.
   * @returns {Record<string, string>} A list of critical applications.
   */
  getConditionalCritical(target) {
    let result = {};
    // Attack bonuses can only apply as critical confirm bonus
    if (target === "attack") {
      result = { ...result, normal: "PF1.Normal", crit: "PF1.Critical.ConfirmBonus" };
    }
    // Damage bonuses can be multiplied or not
    if (target === "damage") {
      result = { ...result, normal: "PF1.Normal" };
      if (this.hasAttack) {
        result = { ...result, crit: "PF1.OnCritBonusFormula", nonCrit: "PF1.NonMultBonusFormula" };
      }
    }
    return result;
  }

  /**
   * Generate attacks.
   *
   * @param {object} [options] - Options
   * @param {boolean} [options.full=true] - Full attack
   * @param {object} [options.rollData] - Roll data
   * @param {boolean} [options.resolve=false] - If the bonuses are to be resolved directly.
   * @param {boolean} [options.conditionals=false] - Include conditional modifications. Requires `resolve` to be enabled.
   * @param {boolean} [options.bonuses=false] - Include other bonuses. Requires `resolve` to be enabled.
   * @returns {Array<pf1.components.AttackInstance>} - Array of attack data, with only name and basic bonuses filled.
   */
  getAttacks({ full = true, rollData, resolve = false, conditionals = false, bonuses = false } = {}) {
    rollData ||= this.getRollData();

    const exAtkCfg = pf1.config.extraAttacks[this.extraAttacks?.type] ?? {};

    const bonusToAll = exAtkCfg.modToAll;

    /**
     * Counter for unnamed or other numbered attacks, to be incremented with each usage.
     * Starts at 1 to account for the base attack.
     */
    let unnamedAttack = 0;
    const unnamedAttackNames = new Set();
    /**
     * @param {string} name
     * @param {string} template
     * @returns {string}
     */
    const getUniqueName = (name, template) => {
      if (template && !template.includes("{0}")) template = null;
      let label = name;
      while (unnamedAttackNames.has(label) || !label) {
        unnamedAttack += 1;
        if (template) {
          if (game.i18n.has(template)) label = _loc(template, { 0: unnamedAttack });
          else label = template.replace("{0}", unnamedAttack);
        }
        else label = _loc("PF1.ExtraAttacks.Formula.LabelDefault", { 0: unnamedAttack });
      }
      unnamedAttackNames.add(label);
      return label;
    };

    rollData.attackCount = 0;

    /**
     * Replace roll data that won't be available after
     *
     * @param {string} formula
     * @param {object} data
     * @returns {string}
     */
    const replaceSpecificRollData = (formula, data) => {
      return formula.replace(/@\w+\b/, (m) => {
        const p = m.slice(1);
        if (p in data) return data[p];
        return m;
      });
    };

    const _rollData = {
      attackCount: 0,
      attackSetCount: 0,
      formulaicAttack: 0,
    };

    if (full) rollData.fullAttack = 1;

    const addFormulaPart = (parts, part, flavor) => {
      if (!part?.length) return;
      part = replaceSpecificRollData(part, _rollData);

      if (!part.includes("@")) {
        part = pf1.utils.formula.simplify(part); // Reduce (0 + 0) to 0 or other similar cases
      }

      if (part.length && part !== "0") {
        parts.push({ formula: part, flavor: _loc(flavor) });
      }
    };

    const flavor = exAtkCfg.flavor ? _loc(exAtkCfg.flavor) : "";

    // Initial attack
    const firstAttackBonuses = [];
    addFormulaPart(firstAttackBonuses, bonusToAll, flavor);

    const attacks = [
      new pf1.components.AttackInstance(getUniqueName(this.attackName), { bonuses: firstAttackBonuses }),
    ];

    // Extra attacks
    if (full) {
      /** @type {boolean} */
      const revisedActions = game.settings.get(PF1CONST.SYSTEM_ID, "unchainedActionEconomy");

      let attackCount = 0;

      /**
       *
       * @param {string} countFormula - Extra attack counter
       * @param {string} bonusFormula  - Extra attack modifier
       * @param {string} label - Attack label
       * @param {*} bonusLabel - Modifier label
       * @param {object} [options] - Additional attack instance options
       * @returns
       */
      const parseAttacks = async (countFormula, bonusFormula, label, bonusLabel, options) => {
        // Soft assign zero formula to deal with empty string causing parameter init to fail
        countFormula ||= "0";
        bonusFormula ||= "0";
        // intentionally matching "0" and ""
        if (!countFormula || countFormula == 0) return;

        const exAtkCount
          = RollPF.safeRollSync(countFormula, rollData, undefined, undefined, { minimized: true })?.total ?? 0;
        if (exAtkCount <= 0) return;

        try {
          for (let i = 0; i < exAtkCount; i++) {
            const _rollData = {
              attackCount: ++attackCount,
              attackSetCount: i,
              formulaicAttack: i + 1, // Add and update attack counter
            };

            const bonuses = [];
            if (bonusToAll?.length) {
              addFormulaPart(bonuses, replaceSpecificRollData(bonusToAll, _rollData), flavor);
            }
            if (bonusFormula?.length) {
              addFormulaPart(bonuses, replaceSpecificRollData(bonusFormula, _rollData), bonusLabel);
            }

            // Attack label
            /** @type {string} */
            const alabel = game.i18n.has(label) ? _loc(label, { 0: i + 1 }) : label?.replace("{0}", i + 1);

            attacks.push(
              new pf1.components.AttackInstance(getUniqueName(alabel, label), {
                bonuses,
                // Continue counting if similar to initial attack name
                // If formulaic attacks have a non-default name, number them with their own counter; otherwise, continue unnamed attack numbering
                rollData: _rollData,
                order: i,
                ...options,
              }),
            );
          }
        }
        catch (err) {
          console.error(err);
        }
      };

      if (exAtkCfg.iteratives && !revisedActions) {
        parseAttacks(
          pf1.config.iterativeExtraAttacks,
          pf1.config.iterativeAttackModifier,
          null,
          _loc("PF1.Iterative"),
          { type: "iterative" },
        );
      }
      // TODO: Revised Action Economy

      // Add attacks defined by configuration
      if (exAtkCfg.count) {
        // @deprecated
        if (exAtkCfg.attackName) {
          foundry.utils.logCompatibilityWarning(
            "ExtraAttackConfig#attackName is deprecated in favor of ExtraAttackConfig#attackLabel",
            {
              since: "PF1 v12",
              until: "PF1 v13",
            },
          );
          exAtkCfg.attackLabel ||= exAtkCfg.attackName;
        }

        parseAttacks(exAtkCfg.count, exAtkCfg.bonus, exAtkCfg.attackLabel, exAtkCfg.bonusLabel || flavor, {
          type: "extra",
        });
      }

      // Add manually entered explicit extra attacks
      if (exAtkCfg.manual) {
        const extraAttacks = this.extraAttacks?.manual ?? [];
        for (const [index, { name, formula }] of extraAttacks.entries()) {
          if (name) unnamedAttackNames.add(name);

          const _rollData = {
            attackCount: attacks.length,
          };

          const bonuses = [];
          if (bonusToAll?.length) {
            addFormulaPart(bonuses, replaceSpecificRollData(bonusToAll, _rollData));
          }

          // Use defined label, or fall back to continuously numbered default attack name
          const attack = new pf1.components.AttackInstance(name || getUniqueName(), { bonuses, type: "manual" });
          attack.manualIndex = index;
          attacks.push(attack);
        }
      }

      // Add custom extra attack formula
      if (exAtkCfg.formula) {
        const formulaCfg = this.extraAttacks.formula ?? {};
        parseAttacks(formulaCfg.count, formulaCfg.bonus, formulaCfg.label, undefined, { type: "formulaic" });
      }
    }

    // TODO: Move this to be part of the output data as formulas
    if (resolve) {
      const condBonuses = Array.from({ length: attacks.length }, () => 0);
      if (conditionals) {
        // Conditional modifiers
        const conds = this.conditionals.filter((c) => c.default && c.modifiers.find((sc) => sc.target === "attack"));
        for (const c of conds) {
          for (const cc of c.modifiers) {
            const bonusRoll = RollPF.safeRollSync(cc.formula, rollData, undefined, undefined, { minimize: true });
            if (bonusRoll.total === 0) continue;

            const atkIndex = Number(cc.subTarget?.match(/^attack\.(?<index>\d+)$/)?.groups.index);
            if (atkIndex in condBonuses) condBonuses[atkIndex] += bonusRoll.total;

            const manualIndex = Number(cc.subTarget?.match(/^manualAttack_(?<index>\d+)$/)?.groups.index);
            const manualAtkIndex = attacks.findIndex((attack) => attack.manualIndex === manualIndex);
            if (manualAtkIndex in condBonuses) condBonuses[manualAtkIndex] += bonusRoll.total;
          }
        }
      }

      let totalBonus = 0;
      if (bonuses) {
        const sources = this.item.getAttackSources(this.id, { rollData });
        for (const src of sources) {
          /** @type {number | string}} */
          let value = src.value;
          if (typeof value === "string") {
            const roll = RollPF.safeRollSync(value, rollData, undefined, undefined, { minimize: true });
            value = roll.total;
          }
          totalBonus += value;
        }
      }

      rollData.fullAttack = 1;

      for (const [i, atk] of attacks.entries()) {
        rollData.attackCount = i;
        atk.bonus = totalBonus + condBonuses[i];

        for (const bonus of atk.bonuses) {
          const roll = RollPF.safeRollSync(bonus.formula, rollData, undefined, undefined, { minimize: true });
          atk.bonus += roll.total;
        }

        delete rollData.attackCount;
      }
    }

    return attacks;
  }

  /**
   * Use action.
   *
   * @see {@link pf1.components.ActionUseData}
   *
   * @category User
   * @param {object} options - Options
   * @param {Event} [options.ev] - Deprecated in favor of `event`
   * @param {Event} [options.event] - Triggering event
   * @param {string} [options.actionId] - The ID of the action to use, defaults to the first action
   * @param {number} [options.cost=null] - Cost override. Replaces charge cost or slot cost as appropriate.
   * @param {boolean} [options.skipDialog=game.settings.get(PF1CONST.SYSTEM_ID, "skipActionDialogs")] - Whether to skip the dialog for this action
   * @param {boolean} [options.chatMessage=true] - Whether to send a chat message for this action
   * @param {string} [options.dice=pf1.dice.D20RollPF.STANDARD_ROLL] - The base dice to roll for this action
   * @param {string} [options.messageMode] - The mode to use for the chat message
   * @param {pf1.documents.TokenDocumentPF} [options.token] - Token this action is for, if any.
   * @param {UseOptions} [options.useOptions] - Additional use options.
   * @throws {Error} - On some invalid inputs.
   * @throws {TypeError} - On values being wrong type
   * @returns {Promise<pf1.components.ActionUse | pf1.components.ActionUseData | void>} - Action use, shared data, or nothing.
   */
  async use({
    ev = null,
    event = null,
    chatMessage = true,
    token = this.actor?.token,
    ...useOptions
  } = {}) {
    if (typeof useOptions.options === "object") {
      foundry.utils.logCompatibilityWarning(
        "`options` parameter of Action#use() is deprecated in favor of including them directly.",
        {
          since: "PF1 v12",
          until: "PF1 v13",
        },
      );
      const deprecated = useOptions.options;
      delete useOptions.options;
      foundry.utils.mergeObject(useOptions, deprecated);
    }

    if (useOptions.measureTemplate !== undefined) {
      foundry.utils.logCompatibilityWarning(
        "`measureTemplate` parameter of Action#use() is deprecated in favor of `areaTemplate`.",
        {
          since: "PF1 v12",
          until: "PF1 v13",
        },
      );
      useOptions.areaTemplate ??= useOptions.measureTemplate;
    }

    if (ev) {
      foundry.utils.logCompatibilityWarning("`ev` parameter of Action#use() is deprecated in favor of `event`", {
        since: "PF1 v12",
        until: "PF1 v13",
      });
      event ??= ev;
    }

    token ??= this.actor?.getActiveTokens(true, true)[0];

    // Prepare variables
    const options = { event, token, chatMessage };
    Hooks.call("pf1.action.shared.init", this, useOptions, options); // @experimental
    const shared = new pf1.components.ActionUseData(this, useOptions, options);
    await shared._prepare();

    return new pf1.components.ActionUse(shared).process();
  }

  /**
   * Prune data
   *
   * @internal
   * @category Document
   * @param {ActionData} source - Raw data
   */
  static pruneData(source) {
    pf1.utils.internal.cullEmpty(source);

    if (!source.img) delete source.img;
    if (!source.tag) delete source.tag;
    if (!source.bab) delete source.bab;

    if (source.actionType === "other") delete source.actionType;

    if (source.activation) {
      if (source.activation.cost === 1) delete source.activation.cost;
      if (source.activation.cost === null) delete source.activation.cost;
      if (source.activation.unchained) {
        if (source.activation.unchained.cost === 1) delete source.activation.cost;
        if (source.activation.unchained.cost === null) delete source.activation.unchained.cost;
        if (foundry.utils.isEmpty(source.activation.unchained)) delete source.activation.unchained;
      }
      if (foundry.utils.isEmpty(source.activation)) delete source.activation;
    }

    if (!source.maneuverType) delete source.maneuverType;

    if (source.enh) {
      if (source.enh.value === null) delete source.enh.value;
      if (foundry.utils.isEmpty(source.enh)) delete source.enh;
    }

    if (!source.attackName) delete source.attackName;
    if (!source.attackBonus) delete source.attackBonus;
    if (!source.critConfirmBonus) delete source.critConfirmBonus;
    if (source.areaTemplate) {
      if (source.areaTemplate?.type) {
        if (source.areaTemplate.count?.length === 0) delete source.areaTemplate.count;
        if (source.areaTemplate.origin) {
          if (source.areaTemplate.origin.self === false) delete source.areaTemplate.origin.self;
          if (source.areaTemplate.origin.center === false) delete source.areaTemplate.origin.center;
          if (foundry.utils.isEmpty(source.areaTemplate.origin)) delete source.areaTemplate.origin;
        }
      }
      else {
        delete source.areaTemplate;
      }
    }
    if (!source.extraAttacks?.type) delete source.extraAttacks;

    if (source.extraAttacks) {
      if (source.extraAttacks.type) {
        if (source.extraAttacks.formula) {
          if (!source.extraAttacks.formula.count) delete source.extraAttacks.formula.count;
          if (!source.extraAttacks.formula.bonus) delete source.extraAttacks.formula.bonus;
          if (!source.extraAttacks.formula.label) delete source.extraAttacks.formula.label;
          if (foundry.utils.isEmpty(source.extraAttacks.formula)) delete source.extraAttacks.formula;
        }
        if (!source.extraAttacks.label) delete source.extraAttacks.label;
        if (!source.extraAttacks.manual?.length) delete source.extraAttacks.manual;
      }
      else {
        // No type, the entire structure is pointless
        delete source.extraAttacks;
      }
    }
    if (source.save) {
      if (source.save.harmless === false) delete source.save.harmless;
      if (source.save.dc?.length === 0) delete source.save.dc;
      if (source.save.description?.length === 0) delete source.save.description;

      if (!source.save.type) {
        delete source.save.type;
        delete source.save.dc;
      }

      if (foundry.utils.isEmpty(source.save)) delete source.save;
    }
    if (!source.held) delete source.held;
    if (source.duration) {
      if (!source.duration?.units) delete source.duration;
      if (source.duration?.dismiss === false) delete source.duration.dismiss;
      if (source.duration?.concentration === false) delete source.duration.concentration;
      if (foundry.utils.isEmpty(source.duration)) delete source.duration;
    }

    if (!source.target?.value) delete source.target;

    if (source.targets) {
      if (source.targets.enabled === true) delete source.targets.enabled;
      if (source.targets.limit?.length === 0) delete source.targets.limit;
      if (!source.targets.disposition) delete source.targets.disposition;
      if (foundry.utils.isEmpty(source.targets)) delete source.targets;
    }

    if (!source.uses?.self?.per) delete source.uses?.self;
    if (!(source.uses?.spellPointCost?.length > 0)) delete source.uses?.spellPointCost;
    if (!source.uses?.cost?.length) delete source.uses?.cost;
    if (source.uses?.perAttack === false) delete source.uses.perAttack;
    if (foundry.utils.isEmpty(source.uses)) delete source.uses;

    if (!source.ability?.damage) {
      delete source.ability?.damage;
      delete source.ability?.damageMult;
      delete source.ability?.max;
    }

    if (source.ability?.critMult <= 1) source.ability.critMult = 1;
    if (!source.ability?.critRange) delete source.ability?.critMult;

    // Remove
    if (["other", "save", "spellSave", "heal"].includes(source.actionType || "other")) {
      delete source.ability?.attack;
      delete source.ability?.critMult;
      delete source.ability?.critRange;
      delete source.critConfirmBonus;
    }

    if (!source.ability?.attack) delete source.ability?.attack;
    if (source.ability?.damageMult === null) delete source.ability?.damageMult;
    if (source.ability?.max === null) delete source.ability.max;
    if (foundry.utils.isEmpty(source.ability)) delete source.ability;

    // Delete default power attack values
    if (source.powerAttack?.multiplier === null) delete source.powerAttack?.multiplier;
    if (source.powerAttack?.damageBonus === 2 || source.powerAttack?.damageBonus === null)
      delete source.powerAttack?.damageBonus;
    const canCrit = source.ability?.critRange > 0 && source.ability?.critMult > 1;
    if (!canCrit || source.powerAttack?.critMultiplier === 1 || source.powerAttack?.critMultiplier === null)
      delete source.powerAttack?.critMultiplier;
    if (foundry.utils.isEmpty(source.powerAttack)) delete source.powerAttack;

    if (!source.area) delete source.area;
    if (!source.effect) delete source.effect;
    if (source.notes) {
      if (!source.notes.effect?.length) delete source.notes.effect;
      if (!source.notes.footer?.length) delete source.notes.footer;
    }
    if (foundry.utils.isEmpty(source.notes)) delete source.notes;

    if (source.range?.units) {
      if (!source.range?.minUnits) delete source.range?.minValue;
      if (source.range?.maxIncrements === 1) delete source.range?.maxIncrements;
    }
    else {
      delete source.range;
    }

    if (source.material) {
      if (!source.material.normal?.value && !source.material.normal?.custom) delete source.material?.normal;
      if (!(source.material.addon?.length > 0)) delete source.material?.addon;
      if (Object.keys(source.material).length === 0) delete source.material;
    }

    if (source.naturalAttack) {
      if (source.naturalAttack.primary === true) delete source.naturalAttack.primary;
      if (source.naturalAttack.secondary) {
        if (source.naturalAttack.secondary.attackBonus?.length === 0) delete source.naturalAttack.secondary.attackBonus;
        if (source.naturalAttack.secondary.damageMult === 0.5) delete source.naturalAttack.secondary.damageMult;
        if (foundry.utils.isEmpty(source.naturalAttack.secondary)) delete source.naturalAttack.secondary;
      }
      if (foundry.utils.isEmpty(source.naturalAttack)) delete source.naturalAttack;
    }

    if (source.alignments) {
      for (const [key, value] of Object.entries(source.alignments)) {
        if (value === null) delete source.alignments[key];
      }
      if (foundry.utils.isEmpty(source.alignments)) delete source.alignments;
    }

    // Prune child models
    // HACK: .toObject() only clones _source and thus never calls .toObject() on the child models
    if (source.damage) {
      for (const [partId, parts] of Object.entries(source.damage)) {
        if (parts?.length) {
          for (const part of parts) {
            pf1.models.action.DamagePartModel.pruneData(part);
          }
        }
        else {
          delete source.damage[partId];
        }
      }

      if (Object.keys(source.damage).length === 0) delete source.damage;
    }

    if (source.extraAttacks?.manual?.length) {
      for (const exAtk of source.extraAttacks.manual) {
        ExtraAttackModel.pruneData(exAtk);
      }
    }

    if (foundry.utils.isEmpty(source.conditionals)) {
      delete source.conditionals;
    }
    else {
      for (const cond of Object.values(source.conditionals)) {
        pf1.models.components.Conditional.pruneData(cond);
      }
    }

    if (source.ammo) {
      if (!source.ammo?.type) delete source.ammo.type;
      if (source.ammo?.misfire === null) delete source.ammo.misfire;
      if (source.ammo?.cost === null || source.ammo?.cost === undefined) delete source.ammo?.cost;
      if (foundry.utils.isEmpty(source.ammo)) delete source.ammo;
    }

    if (!source.soundEffect) delete source.soundEffect;
    if (!source.description) delete source.description;

    if (!source.splash) delete source.splash;
    if (!source.touch) delete source.touch;
    if (!source.nonlethal) delete source.nonlethal;

    if (source.alwaysUsable === false) delete source.alwaysUsable;

    if (foundry.utils.isEmpty(source.flags)) delete source.flags;
  }

  /** @type {WeakRef<pf1.applications.component.ActionSheet>} */
  #sheet;

  /**
   * Current sheet.
   *
   * @remarks
   * - Initializes a new sheet if one doesn't exist yet.
   *
   * @type {pf1.applications.component.ActionSheet}
   */
  get sheet() {
    let sheet = this.#sheet?.deref();
    if (!sheet) {
      // Make sure .apps doesn't have lingering old instance to re-use
      sheet = Object.values(this.apps).find(
        (app) => app instanceof pf1.applications.component.ActionSheet && app.action === this,
      );
      // Otherwise initialize new sheet
      sheet ??= new pf1.applications.component.ActionSheet({ document: this });

      // Store weak reference so it can be garbage collected if unused
      this.#sheet = new WeakRef(sheet);

      // TODO: Add a timer to free the sheet from memory after being unused?
    }
    return sheet;
  }

  /**
   * Render all connected application instances.
   *
   * @category Document
   * @param {boolean} [force=false] - Force rendering
   * @param {object} [context={}] - Optional context
   */
  render(force = false, context = {}) {
    for (const app of Object.values(this.apps)) {
      app.render(force, foundry.utils.deepClone(context));
    }
  }

  /**
   * On-delete handling
   *
   * @hidden
   * @internal
   */
  _onDelete() {
    for (const app of Object.values(this.apps)) {
      app.close({ pf1: { action: "delete" }, submit: false, force: true });
    }
  }

  /**
   * Duration in seconds
   *
   * @internal
   * @param {object} [options] - Additional options
   * @param {boolean} [options.interactive=false] - Directly triggered from user interaction
   * @param {object} [options.rollData] - Roll data
   * @returns {Promise<number | null>} Duration in seconds or null if if it has no (known) duration.
   */
  async getDuration({ rollData, interactive = false } = {}) {
    const { units, value: formula } = this.duration;
    if (!units) return null;

    switch (units) {
      case "turn":
      case "inst":
        return 0;
      case "spec":
      case "perm":
      case "seeText":
        return null;
    }

    if (!formula) return null;

    rollData ??= this.getRollData();

    // Add total duration in seconds
    let seconds = 0;

    const droll = await RollPF.safeRoll(formula, rollData, undefined, undefined, { allowInteractive: interactive });
    const duration = droll.total;

    switch (units) {
      case "round":
        seconds = duration * CONFIG.time.roundTime;
        break;
      case "minute":
        seconds = duration * 60;
        break;
      case "hour":
        seconds = duration * 3_600; // * 60 * 60
        break;
      case "day":
        seconds = duration * 24 * 3_600; // * 86_400
        break;
      case "week":
        seconds = duration * 7 * 86_400;
        break;
      case "month":
        seconds = duration * 30 * 86_400;
        break;
      case "year":
        seconds = duration * 365 * 86_400;
        break;
    }

    return seconds;
  }
}
