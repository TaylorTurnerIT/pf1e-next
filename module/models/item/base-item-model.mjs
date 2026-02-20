import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { RollPF } from "@dice/roll.mjs";

/**
 * Base Item Model
 *
 * Datamodel expressing common elements to all items.
 *
 * @hideconstructor
 */
export class BaseItemModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  /**
   * @category Document
   * @internal
   * @readonly
   */
  static metadata = Object.freeze({
    type: null,
    label: null,
    isPhysical: false,
    classAssociation: false,
    supplementLevel: false,
  });

  /**
   * @hidden
   * @override
   */
  static defineSchema(initialData = {}) {
    const fields = foundry.data.fields;

    const optional = { required: false };
    const optionalString = { ...optional, nullable: false };
    const optionalObject = { ...optional };
    const optionalArray = { ...optional };

    const nonEmpty = { nullable: false, blank: false };

    return {
      // Common
      tag: new fields.StringField({ ...optionalString }),
      subType: new fields.StringField({ ...nonEmpty, initial: initialData.subType }),
      description: new fields.SchemaField(
        {
          value: new fields.HTMLField({ ...optionalString }),
          instructions: new fields.HTMLField({ ...optionalString }),
          summary: new fields.StringField({ ...optionalString }),
        },
        { ...optionalObject }
      ),
      tags: new fields.SetField(new fields.StringField({ blank: false }), { ...optionalArray }),
      sources: new fields.ArrayField(new fields.EmbeddedDataField(pf1.models.components.SourceModel), {
        required: false,
      }),

      // Changes tab
      changes: new fields.ArrayField(new fields.EmbeddedDataField(pf1.components.ItemChange), { required: false }),
      changeFlags: new fields.SetField(new fields.StringField({ blank: false }), { required: false }),
      contextNotes: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.components.ContextNote), {
        required: false,
      }),

      // Proficiencies
      classSkills: new fields.SetField(new fields.StringField({ blank: false }), { required: false }),
      languages: new fields.SetField(new fields.StringField({ blank: false }), { required: false }),
      weaponProf: new fields.SetField(new fields.StringField({ blank: false }), { required: false }),
      armorProf: new fields.SetField(new fields.StringField({ blank: false }), { required: false }),

      // Transformations
      creatureTypes: new fields.SetField(new fields.StringField(), { required: false }),
      creatureSubtypes: new fields.SetField(new fields.StringField(), { required: false }),

      // Alignment
      alignmentChange: new fields.SchemaField(
        {
          type: new fields.StringField({ choices: ["absolute", "relative"], required: false }),
          value: new fields.StringField({
            choices: ["l", "c", "g", "e", "lg", "ng", "cg", "ln", "tn", "cn", "le", "ne", "ce"],
            required: false,
          }),
          step: new fields.NumberField({ min: 1, max: 2, required: false }),
        },
        { required: false, nullable: true }
      ),

      // ER/DR
      ...pf1.models.fields.factory.resistances(),
      di: new fields.SetField(new fields.StringField({ blank: false }), { required: false }), // damage immunities
      dv: new fields.SetField(new fields.StringField({ blank: false }), { required: false }), // damage vulnerabilities
      ci: new fields.SetField(new fields.StringField({ blank: false }), { required: false }), // condition & effect immunities

      // Advanced tab
      flags: new fields.SchemaField(
        {
          boolean: new fields.SetField(new fields.StringField({ blank: false }), { required: false }),
          dictionary: new fields.ObjectField({ required: false }), // TODO: Make this a TOF
        },
        { required: false }
      ),
      scriptCalls: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.components.ItemScriptCall), {
        required: false,
      }),

      // Links tab
      links: new fields.SchemaField(
        {
          children: new fields.ArrayField(new fields.EmbeddedDataField(pf1.models.components.LinkModel), {
            required: false,
          }),
          supplements: new fields.ArrayField(new fields.EmbeddedDataField(pf1.models.components.LinkModel), {
            required: false,
          }),
        },
        { ...optionalObject }
      ),
      config: new fields.SchemaField(
        {
          chatSummary: new fields.BooleanField({ ...optional }),
        },
        { ...optional }
      ),
    };
  }

  /**
   * @override
   * @hidden
   */
  async _preCreate(data, context, user) {
    await super._preCreate(data, context, user);

    // Ensure unique Change IDs
    // TODO: Convert Changes to use TOF
    const actor = this.parent.actor;
    if (actor && data?.system?.changes?.length > 0) {
      /** @type {Array<ItemChange>} */
      const changes = data.system.changes;

      /** @type {Set<string>} */
      let ids = new Set();
      while (ids.size < changes.length) ids.add(foundry.utils.randomID(8));
      ids = [...ids];
      for (const c of changes) c._id = ids.pop();
      this.updateSource({ changes });
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} data - Creation data
   * @param {object} context - Creation context options
   * @param {string} userId - Triggering user ID
   */
  _onCreate(data, context, userId) {
    super._onCreate(data, context, userId);

    if (userId !== game.user.id) return;

    // TODO: Make this use metadata
    if (this.isActive) {
      // Simulate toggling a feature or buff on
      if (["buff", "feat"].includes(this.parent.type)) {
        this.parent.executeScriptCalls("toggle", { state: true });
      }
    }
  }

  /**
   * @hidden
   * @override
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {User} user - Triggering user
   */
  async _preUpdate(changed, context, user) {
    context.adjustedSize = this.adjustsSize;
    context.adjustedVision = this.adjustsVision;

    await super._preUpdate(changed, context, user);

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff

    // Ensure tag is not invalid
    // TODO: Move this to the field definition
    if (changed.system.tag) {
      changed.system.tag = pf1.utils.createTag(changed.system.tag, { allowUpperCase: true, camelCase: false });
    }

    // Make sure stuff remains an array
    // TODO: Obsolete this
    const keepPaths = ["changes"];

    const oldData = this.toObject();
    for (const path of keepPaths) {
      pf1.utils.internal.keepUpdateArray(oldData, changed.system, path);
    }

    // Ensure class associations remain in level order
    /** @type {Array<pf1.models.components.LinkModel | undefined>} */
    const supplements = changed.system.links?.supplements;
    if (supplements?.length) {
      for (const link of supplements) link.level;
      supplements.sort((a, b) => (a.level ?? 0) - (b.level ?? 0));

      changed.system.links.supplements = supplements;
    }

    await this._chargePreUpdate(changed, context);
  }

  /**
   * Handle charge update sanity checking, constraining them to reasonable values,
   *   and propagating to parent items if charges are shared.
   *
   * @internal
   * @param {object} changed - Changed data
   * @param {object} context - Context
   */
  async _chargePreUpdate(changed, context) {
    const uses = changed.system.uses;
    if (!uses) return;

    // Make sure charges doesn't exceed max charges
    if (uses?.value && this.isCharged) {
      const maxCharges = this.maxCharges;
      if (uses.value > maxCharges) uses.value = maxCharges;

      const link = this.parent.links.charges;
      if (link) {
        // Update charges for linked item. This will cascade if items are linked more.
        await link.update({ "system.uses.value": uses.value }, context);
        // Remove updating current item's inherited value
        delete uses.value;
      }
    }

    // If source is added/modified, delete secondary data
    if (uses.source?.length) {
      // TODO: Simplify with v14
      uses["-=value"] = null;
      uses["-=maxFormula"] = null;
      uses["-=per"] = null;
      uses["-=rechargeFormula"] = null;
      delete uses.value;
      delete uses.maxFormula;
      delete uses.per;
      delete uses.rechargeFormula;
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} changed - Changed data
   * @param {object} context - Context
   * @param {string} userId - Triggering user ID
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    // TODO: Base this on metadata
    const oldLevel = context.pf1?.memorized?.[this.parent.id]?.level;
    if (oldLevel !== undefined && oldLevel !== this.level) {
      const level = {
        previous: oldLevel,
        new: this.level,
      };

      this.parent.executeScriptCalls("changeLevel", { level });
    }
  }

  /**
   * Parent datamodel (item document) migration
   *
   * AVOID USING THIS
   *
   * @abstract
   * @param {object} _source - Document source data
   */
  static migrateParentData(_source) {}

  /**
   * Adjust temporary item before creation
   *
   * @abstract
   * @protected
   * @param {ItemPF} [item] - Temporary document
   * @param {object} [data] - Creation data
   * @param {boolean} [override=false] - Override values even if defined
   */

  static _adjustNewItem(item, data, override = false) {}

  /**
   * Return active state change from data if present
   *
   * This is a hack to allow item-type agnostic active state change detection.
   *
   * @abstract
   * @internal
   * @experimental
   * @param {object} changed
   * @returns
   */
  _activeStateChange(changed) {
    return false;
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    // Subtype
    // @since 2022-12-21
    // Abandoned migration as it depends on document type

    // Replace complicated custom tag definition
    // @since ???
    if (source.useCustomTag === false) {
      source.tag = undefined;
    }

    // @since ???
    if (source.ammoType?.length) {
      source.ammo ??= {};
      source.ammo.type ??= source.ammoType;
    }

    // Flags
    // @since ???
    if (source.flags) {
      // Convert boolean flags to Set
      const bFlags = source.flags.boolean;
      if (bFlags && !Array.isArray(bFlags)) {
        source.flags.boolean = Object.keys(source.flags.boolean);
      }

      // Convert tuple into record
      const dFlags = source.flags.dictionary;
      if (Array.isArray(dFlags)) {
        source.flags.dictionary = {};
        for (const [key, value] of dFlags) {
          source.flags.dictionary[key] = value;
        }
      }
    }

    // Flatten tuple tags
    // @since PF1 v9
    if (source.tags?.length) {
      if (typeof source.tags[0] !== "string") {
        source.tags = source.tags.flat();
      }
    }

    // @since PF1 v11
    // Uniform traits
    const traitKeys = ["armorProf", "languages", "weaponProf", "creatureTypes", "creatureSubtypes"];
    for (const key of traitKeys) {
      const trait = source[key];
      if (!trait) continue;
      const update = pf1.migrations._migrateAnyTrait(trait);
      if (update) source[key] = update;
    }

    // Added with PF1 v10
    // Migrate sim/mar to simple/martial
    if (source.weaponProf?.length) {
      const wprofmap = {
        sim: "simple",
        mar: "martial",
      };

      const oldKeys = new Set(Object.keys(wprofmap));
      if (source.weaponProf.some((p) => oldKeys.has(p))) {
        source.weaponProf = source.weaponProf.map((p) => wprofmap[p] || p);
      }
    }

    // Class skills Record<string,boolean> to Set<string>
    // @since PF1 vNEXT
    if (typeof source.classSkills === "object" && !Array.isArray(source.classSkills)) {
      source.classSkills = Object.entries(source.classSkills)
        .filter(([_, v]) => v)
        .map(([k]) => k);
    }

    // Change flags
    if (source.changeFlags) {
      // Record<string,boolean> to Set<string>
      // @since PF1 vNEXT
      if (source.changeFlags && !Array.isArray(source.changeFlags)) {
        const flags = new Set();
        for (const [k, v] of Object.entries(source.changeFlags)) {
          if (v === true) flags.add(k);
        }
        source.changeFlags = [...flags];
      }

      // Dwarf-like encumbrance to distinct flags
      // @since 2023-11-15
      if (source.changeFlags?.length) {
        const flags = new Set(source.changeFlags);
        if (flags.has("noEncumbrance")) {
          flags.delete("noEncumbrance");
          flags.add("noMediumEncumbrance");
          flags.add("noHeavyEncumbrance");
          source.changeFlags = [...flags];
        }
      }
    }

    // Traits
    // Convert {value:string[], custom:string} into string[]
    const keys = [
      "armorProf",
      "descriptors",
      "subschool",
      "languages",
      "weaponGroups",
      "weaponProf",
      "creatureTypes",
      "creatureSubtypes",
      "conditions",
    ];

    for (const key of keys) {
      const trait = source[key];
      if (!trait) continue; // Missing
      if (Array.isArray(trait)) continue;

      const selections = pf1.migrations._migrateAnyTrait(trait);
      if (selections) source[key] = selections;
    }

    if (source.uses) {
      // Migrate unlimited to empty selection, as the two are identical in meaning
      // Added with PF1 v10
      if (source.uses.per === "unlimited") {
        source.uses.per = "";
      }

      // @since ???
      const toggle = source.uses.autoDeductCharges;
      if (toggle === false) {
        source.uses.cost ??= "0";
      }

      // Added with PF1 vNEXT
      if (source.uses.autoDeductChargesCost !== undefined) {
        source.uses.cost ??= source.uses.autoDeductChargesCost;
      }
    }

    // @since v11
    if (source.held === "normal") {
      source.held = "1h";
    }

    // @since PF vNEXT
    // Convert ContextNote[] into Record<string,ContextNote>
    if (Array.isArray(source.contextNotes)) {
      const notes = {};
      for (const note of source.contextNotes) {
        let id = foundry.utils.randomID();
        while (id in notes) id = foundry.utils.randomID();
        notes[id] = note;
      }
      source.contextNotes = notes;
    }

    // @since PF vNEXT
    // Convert ScriptCall[] into Record<string,ScriptCall>
    if (Array.isArray(source.scriptCalls)) {
      const scripts = {};
      for (const script of source.scriptCalls) {
        let id = foundry.utils.randomID();
        while (id in scripts) id = foundry.utils.randomID();
        scripts[id] = script;
      }
      source.scriptCalls = scripts;
    }

    return super.migrateData(source);
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.description) {
      if (!source.description.summary) delete source.description.summary;
      if (!source.description.value) delete source.description.value;
      if (!source.description.instructions) delete source.description.instructions;
    }

    // Identifier
    if (!source.tag) delete source.tag;
    // Tags
    if (!source.tags?.length) delete source.tags;

    // Changes
    if (source.changes?.length) {
      for (const ch of source.changes) pf1.components.ItemChange.pruneData(ch);
    } else {
      delete source.changes;
    }

    // Context notes
    if (foundry.utils.isEmpty(source.contextNotes)) delete source.contextNotes;
    //else data.contextNotes.forEach((cn) => pf1.components.ContextNote.pruneData(cn));

    // Script calls
    if (source.scriptCalls) {
      if (foundry.utils.isEmpty(source.scriptCalls)) {
        delete source.scriptCalls;
      } else {
        for (const sc of Object.values(source.scriptCalls)) {
          pf1.components.ItemScriptCall.pruneData(sc);
        }
      }
    }

    // Sources
    if (source.sources?.length) {
      for (const s of source.sources) pf1.models.components.SourceModel.pruneData(s);
    } else {
      delete source.sources;
    }

    // Change flags
    if (source.changeFlags) {
      for (const [key, value] of Object.entries(source.changeFlags)) {
        if (!value) delete source.changeFlags[key];
      }

      if (foundry.utils.isEmpty(source.changeFlags)) delete source.changeFlags;
    }

    // Armor proficiency
    if (!source.armorProf?.length) delete source.armorProf;
    // Weapon proficiency
    if (!source.weaponProf?.length) delete source.weaponProf;
    // Languages
    if (!source.languages?.length) delete source.languages;
    // Class skills
    if (!source.classSkills?.length) delete source.classSkills;

    // Dictionary & boolean flags
    if (source.flags) {
      if (foundry.utils.isEmpty(source.flags.boolean)) delete source.flags.boolean;
      if (foundry.utils.isEmpty(source.flags.dictionary)) delete source.flags.dictionary;
      if (foundry.utils.isEmpty(source.flags)) delete source.flags;
    }

    // Child links
    if (source.links) {
      for (const links of Object.values(source.links)) {
        if (!links?.length) continue;
        for (const link of links) {
          pf1.models.components.LinkModel.pruneData(link);
        }
      }

      if (foundry.utils.isEmpty(source.links?.children)) delete source.links.children;
      if (foundry.utils.isEmpty(source.links?.supplements)) delete source.links.supplements;
      if (foundry.utils.isEmpty(source.links)) delete source.links;
    }

    if (!source.creatureTypes?.length) delete source.creatureTypes;
    if (!source.creatureSubtypes?.length) delete source.creatureSubtypes;
    if (!source.classSkills?.length) delete source.classSkills;

    // Links
    if (foundry.utils.isEmpty(source.links)) delete source.links;

    // ER, DR, CI, DV, DI
    if (!source.dr?.length) delete source.dr;
    if (!source.eres?.length) delete source.eres;
    if (!source.di?.length) delete source.di;
    if (!source.ci?.length) delete source.ci;
    if (!source.dv?.length) delete source.dv;

    if (source.actions && foundry.utils.isEmpty(source.actions)) delete source.actions;

    if (source.uses) {
      if (source.uses.source) {
        delete source.uses.value;
        delete source.uses.maxFormula;
        delete source.uses.rechargeFormula;
      } else if (source.uses.per) {
        delete source.uses.source;

        if (source.uses.value === null) delete source.uses.value;
        if (!source.uses.per) delete source.uses.per;
        if (!source.uses.maxFormula) {
          delete source.uses.maxFormula;
          delete source.uses.value;
        }
        if (!source.uses.rechargeFormula) delete source.uses.rechargeFormula;
      } else {
        // Can not clean this instance too much since spells depend on it
      }

      // Clean in all cases
      if (source.uses.cost?.length === 0) delete source.uses.cost;

      if (foundry.utils.isEmpty(source.uses)) delete source.uses;
    }

    // Material
    if (source.material) {
      if (source.material.base) {
        if (source.material.base.custom !== true) delete source.material.base.custom;
        if (!source.material.base.value) delete source.material.base.value;
      }
      if (foundry.utils.isEmpty(source.material.base)) delete source.material.base;

      if (source.material.normal) {
        if (source.material.normal.custom !== true) delete source.material.normal.custom;
        if (!source.material.normal.value) delete source.material.normal.value;
      }
      if (foundry.utils.isEmpty(source.material.normal)) delete source.material.normal;
    }

    // Alignments
    if (source.alignments) {
      for (const [key, value] of Object.entries(source.alignments)) {
        if (value !== true) delete source.alignments[key];
      }
      if (foundry.utils.isEmpty(source.alignments)) delete source.alignments;
    }

    if (source.ammo) {
      for (const [key, value] of Object.entries(source.ammo)) {
        if (value === 0) continue;
        // Delete undefined & null
        if (!value) delete source.ammo[key];
      }
      if (foundry.utils.isEmpty(source.ammo)) delete source.ammo;
    }

    if (source.config) {
      if (source.config.chatSummary === false) delete source.config.chatSummary;
      if (foundry.utils.isEmpty(source.config)) delete source.config;
    }

    if (source.masterwork === false) delete source.masterwork;
  }

  // DATA PREPARATION

  /** @override */
  prepareBaseData() {
    // Initialize identifier
    if ("tag" in this.schema.fields) {
      this.tag ||= pf1.utils.createTag(this.parent.name);
    }

    // Initialize values if missing. Done here instead of the datamodel to avoid unnecessary storage of the initial value.
    this.description ??= {};
    this.description.value ??= "";
    this.description.instructions ??= "";
    this.description.summary ??= "";

    this.flags ??= {};
    this.flags.boolean ??= new Set();
    this.flags.dictionary ??= {};

    this.links ??= {};
    this.links.children ??= [];
    this.links.supplements ??= [];

    if ("uses" in this.schema.fields) {
      // Items inheriting charges from this item
      Object.defineProperty(this.links, "charges", {
        get: () => {
          const tag = this.tag;
          if (!tag?.length) return [];
          const actor = this.parent.actor;
          if (!actor) return [];
          return actor.items
            .filter((i) => i.system.uses?.source?.length && i.system.uses?.source === tag)
            .map((i) => ({
              name: i.name,
              uuid: i.uuid,
              item: i,
            }));
        },
        enumerable: false,
        configurable: false,
      });
    }

    this.classSkills ??= new Set();

    this.tags ??= new Set();
    this.sources ??= [];
    if ("contextNotes" in this.schema.fields) {
      this.contextNotes ??= {};
    }
    if ("scriptCalls" in this.schema.fields) {
      this.scriptCalls ??= {};
    }
    if ("changes" in this.schema.fields) {
      this.changes ??= [];
    }

    if ("material" in this.schema.fields) {
      this.material ??= {};
      this.material.base ??= {};
      this.material.base.custom ??= false;
      this.material.normal ??= {};
      this.material.normal.custom ??= false;
      this.material.addon ??= new Set();
    }
    if ("alignments" in this.schema.fields) {
      this.alignments ??= {};
    }

    if ("uses" in this.schema.fields) {
      this.uses ??= {};

      if (this.uses.per && !this.uses.source) {
        this.uses.value ??= 0;
      }
    }

    if ("changeFlags" in this.schema.fields) {
      this.changeFlags ??= new Set();
    }

    this._prepareTraits();

    this.#addShims();
  }

  /** @internal */
  _prepareTraits() {
    const map = {
      di: pf1.registry.damageTypes,
      dv: pf1.registry.damageTypes,
      ci: pf1.config.conditionTypes,
      descriptors: pf1.config.spellDescriptors,
      weaponGroups: pf1.config.weaponGroups,
      subschool: pf1.config.spellSubschools,
      languages: pf1.config.languages,
      armorProf: pf1.config.armorProficiencies,
      weaponProf: pf1.config.weaponProficiencies,
      creatureTypes: pf1.config.creatureTypes,
      creatureSubtypes: pf1.config.creatureSubtypes,
    };

    for (const [key, labels] of Object.entries(map)) {
      if (key in this.schema.fields) {
        this[key] = new pf1.documents.components.Trait(this[key], labels);
      }
    }
  }

  prepareDerivedData() {
    if (!this.parent?.actor) {
      this.prepareDependentData();
    }
  }

  /**
   * Prepare data dependent on other items
   *
   * Called in actor.prepareDerivedData() when all items are guaranteed to be prepared.
   *
   * @abstract
   */
  prepareDependentData() {
    this._updateChargeLinking();
  }

  /**
   * Update Charge Linking
   *
   * @internal
   */
  _updateChargeLinking() {
    const links = this.parent.links;
    if (!links) return; // Initialization has not happened

    if (!("uses" in this.schema.fields)) return;

    // Linking disabled
    if (!this.uses.source?.length) return;

    // Don't bother with charge linking if not on actor
    const actor = this.parent.actor;
    if (!actor) return;

    const chargeSource = links.charges;

    if (chargeSource) {
      this._updateInheritedCharges(chargeSource);
    } else {
      console.warn(
        '%s has invalid charge linking to "%s"\nUUID: %s',
        this.parent.name,
        this.uses.source,
        this.parent.uuid
      );
    }
  }

  /**
   * Update this item's charges based on provided item.
   *
   * @internal
   * @param {Item} source - Charge source
   */
  _updateInheritedCharges(source) {
    if (!("uses" in this.schema.fields)) return;

    const inherited = source.system.uses;
    if (!inherited) return;

    this.uses.per = inherited.per;
    this.uses.max = inherited.max;
    this.uses.maxFormula = inherited.maxFormula;
    this.uses.value = inherited.value;
    this.uses.rechargeFormula = inherited.rechargeFormula;
  }

  // MODEL METHODS

  /**
   * Visible item name
   *
   * @param {boolean} [asPlayer=false] - If true, return value players see.
   * @returns {string} - Item name
   */

  getName(asPlayer = false) {
    return this.parent.name;
  }

  /**
   * Called by {@link ItemPF#getLabels()}
   *
   * @abstract
   * @protected
   * @param {object} labels
   * @param {object} [options]
   * @param {object} [options.rollData]
   * @param {boolean} [options.isolated]
   */
  getLabels(labels, { rollData, isolated } = {}) {}

  /**
   * DataModel specific roll data
   *
   * @abstract
   * @param {object} result - Roll data
   */
  getRollData(result) {}

  // LIMITED USES

  /** @type {boolean} */
  get isSingleUse() {
    if ("uses" in this.schema.fields) return this.uses.per === "single";
    return false;
  }

  /** @type {boolean} */
  get isCharged() {
    if ("uses" in this.schema.fields) return this.isSingleUse || !!this.uses.per;
    return false;
  }

  /**
   * Finite charges
   *
   * @type {boolean}
   */
  get hasFiniteCharges() {
    if ("uses" in this.schema.fields) {
      return this.isSingleUse || ["charges"].includes(this.uses.per);
    }
    return false;
  }

  /**
   * Remaining charges
   *
   * @type {number}
   */
  get charges() {
    if (!("uses" in this.schema.fields)) {
      return 0;
    }

    // Get linked charges
    const linked = this.parent.links.charges;
    if (linked) return linked.charges;

    if (!this.uses?.per) return Infinity;

    // Get own charges
    if (this.isSingleUse) return this.quantity || 0;
    return this.uses?.value ?? 0;
  }

  /**
   * Consumes are adds charges by default.
   *
   * @type {boolean}
   */
  get autoDeductCharges() {
    return this.getDefaultChargeCost() !== 0;
  }

  /**
   * Get default charge cost for all actions.
   *
   * @param {object} [options] Additional options
   * @param {object} [options.rollData] Roll data instance
   * @returns {number} Number for default cost.
   */
  getDefaultChargeCost({ rollData } = {}) {
    rollData ??= this.parent.getRollData();
    const formula = this.getDefaultChargeFormula();
    // TODO: Support default cost being variable
    return RollPF.safeRollSync(formula, rollData, undefined, undefined, { maximize: true }).total;
  }

  /**
   * Maximum possible charges this item can have.
   *
   * @remarks
   * - Can return zero. Usually signifying something has reduced the potential uses below usability.
   * - Can return infinity, signifying lack of limits.
   *
   * @type {number}
   */
  get maxCharges() {
    // Get linked charges
    const linked = this.parent.links.charges;
    if (linked) return linked.maxCharges;

    if (!this.uses.per) return Infinity;

    // Get own charges
    if (this.isSingleUse) return this.quantity || 0;

    return this.uses?.max ?? Infinity;
  }

  /**
   * Default charge formula.
   *
   * @returns {string} - Charge formula
   */
  getDefaultChargeFormula() {
    return this.uses.cost || "1";
  }

  /**
   * Recharges item's uses, if any.
   *
   * @param {object} options - Options
   * @param {"round"|"minute"|"hour"|"day"|"week"|"any"} [options.period="day"] Recharge period. Use "any" to ignore item's configuration.
   * @param {boolean} [options.exact=false] - Use exact time period. Otherwise "week" for example will also recharge items with "day" period.
   * @param {number} [options.value] - Recharge to specific value, respecting maximum and minimum bounds.
   * @param {boolean} [options.maximize=false] - Recharge to full regardless of recharge formula.
   * @param {boolean} [options.commit=true] - Commit update directly. If false, returns the update data instead.
   * @param {object} [options.rollData] - Roll data instance to use for formulas.
   * @param {object} [options.context] - Update context
   * @returns {Promise<this|object|undefined>} - Promise for the update, update data object, or undefined (no update needed).
   */
  async recharge({ value, period = "day", exact = false, maximize = false, commit = true, rollData, context } = {}) {
    const updateData = (await this._rechargeUses({ value, period, exact, maximize, rollData })) ?? {};
    updateData.actions = this._rechargeActions({ period, exact, rollData })?.actions;

    // Cancel empty update
    if (foundry.utils.isEmpty(updateData)) return;

    if (commit) return this.parent.update({ system: updateData }, context);
    return { system: updateData };
  }

  /**
   * Recharge item uses
   *
   * {@inheritDoc recharge}
   *
   * @protected
   * @param {object} options - Options
   * @param {number} [options.value] - Set charges to specific value
   * @param {string} [options.period] - Recharge only if it matches this time period
   * @param {boolean} [options.exact] - Match only exact time period
   * @param {boolean} [options.maximize] - Maximize instead of using recharge formula
   * @param {object} [options.rollData] - Roll data instance
   * @returns {Promise<object | undefined>} - Update data or undefined if no update is necessary.
   */
  async _rechargeUses({ value, period, exact, maximize, rollData } = {}) {
    if (!("uses" in this.schema.fields)) return; // Not in schema
    if (!this.uses.per) return; // Unlimited uses, recharging meaningless

    // Cancel if charges are managed by different item.
    if (this.parent.links.charges) return;

    // No update when period does not match usage
    if (["charges", "single"].includes(this.uses.per)) {
      // Only charge if time period is any
      if (period !== "any") return;
    } else if (pf1.config.limitedUsePeriodOrder.includes(period) && !exact) {
      // Recharge lesser time periods when using inexact matching
      const idx = pf1.config.limitedUsePeriodOrder.indexOf(period);
      const validPeriods = pf1.config.limitedUsePeriodOrder.slice(0, idx + 1);
      if (!validPeriods.includes(this.uses.per)) return;
    }
    // Otherwise test if "any" period is used
    else if (this.uses.per !== period && period !== "any") return;

    const staticValue = value !== undefined;

    // No specific value given
    if (!staticValue) {
      const formula = this.uses.rechargeFormula || "";
      // Default to maximizing value
      if (formula) {
        rollData ??= this.parent.getRollData();
        const roll = await RollPF.safeRoll(formula, rollData, "recharge", undefined, { allowInteractive: false });
        value = roll.total;

        // Cancel if formula produced invalid value
        if (!Number.isFinite(value))
          return void console.warn(`Formula "${formula}" produced non-numeric value "${value}"`);
      } else {
        if (this.uses.max > 0) maximize = true;
      }
    }

    // Maximize value regardless what value is
    if (maximize) value = this.uses.max;

    // No recharge value established
    if (!Number.isFinite(value)) return;

    // Clamp charge value to
    value = Math.clamp(value, 0, this.uses.max);

    if (value !== this.uses.value) {
      return { uses: { value } };
    }
  }

  /**
   * Update action limited uses
   *
   * {@inheritDoc ItemPF.recharge}
   *
   * TODO: Move this to the action itself.
   *
   * @protected
   * @param {object} options - Options
   * @param {string} [options.period] - Recharge only if matching this time period
   * @param {boolean} options.exact - Exact time period only
   * @param {object} [options.rollData] - Roll data
   * @returns {object|undefined} - Update data or undefined if no update is needed.
   */

  _rechargeActions({ period, exact, rollData } = {}) {
    if (!("actions" in this.schema.fields)) return;
    if (foundry.utils.isEmpty(this.actions)) return;

    const updateData = { actions: {} };

    const changedActions = false;
    for (const action of this.actions) {
      const { id } = action;

      // TODO: Move this handling to the action itself.
      const max = action.uses?.self?.max ?? 0;
      if (!(max > 0)) continue;

      const uses = action.uses?.self;
      const per = uses?.per;
      if (!per) continue;

      if (["charges"].includes(uses.per)) {
        continue;
      } else if (pf1.config.limitedUsePeriodOrder.includes(period) && !exact) {
        // Recharge lesser time periods when using inexact matching
        const idx = pf1.config.limitedUsePeriodOrder.indexOf(period);
        const validPeriods = pf1.config.limitedUsePeriodOrder.slice(0, idx + 1);
        if (!validPeriods.includes(per)) continue;
      }

      if (uses.value < max) {
        updateData.actions[id] = { uses: { self: { value: max } } };
      }
    }

    if (foundry.utils.isEmpty(updateData.actions)) return;

    return updateData;
  }

  // GETTERS

  /**
   * Is this item usable at base level, disregarding per-action details.
   *
   * @type {boolean}
   */
  get canUse() {
    return this.isActive;
  }

  // ACTIVE STATE MANAGEMENT

  /**
   * Is Active
   *
   * This returns composite result of if the item is equipped, has quantity, is not disabled, is not out of charges, etc.
   * and is not representative if the item can be set active or not via {@link setActive}.
   *
   * @see {@link activeState}
   *
   * @type {boolean}
   */
  get isActive() {
    return true;
  }

  /**
   * Active state as per what {@link setActive} would correspond with.
   *
   * @type {boolean}
   */
  get activeState() {
    return true;
  }

  /**
   * Set item's active state.
   *
   * @abstract
   * @param {boolean} active - Active state
   * @param {object} [context] - Optional update context
   * @returns {Promise<this>} - Update promise if item type supports the operation.
   * @throws {Error} - If item does not support the operation.
   */

  async setActive(active, context) {
    throw new Error(`Item type "${this.constructor.metadata.type}" does not support setActive()`);
  }

  #addShims() {
    if (this.uses) {
      Object.defineProperties(this.uses, {
        autoDeductChargesCost: {
          get() {
            foundry.utils.logCompatibilityWarning("uses.autoDeductChargesCost is deprecated in favor of uses.cost", {
              since: "PF1 vNEXT",
              until: "PF1 vNEXT+1",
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
   * Is this a physical item?
   *
   * @abstract
   * @type {boolean}
   */
  get isPhysical() {
    return this.constructor.isPhysical;
  }

  /**
   * {@inheritDoc BaseItemModel#isPhysical}
   */
  static get isPhysical() {
    return false;
  }
}
