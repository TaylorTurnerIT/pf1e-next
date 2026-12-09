import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";
import { RollPF } from "@dice/roll.mjs";
import { validateRuleElement } from "@root/rules/index.ts";

/* Modified by PF1e-Next (2026-12-07): added validated optional `system.rules` array field. */

/**
 * Base Item Model
 *
 * Datamodel expressing common elements to all items.
 *
 * @hideconstructor
 */
export class BaseItemModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  /**
   * @internal
   * @category Document
   * @readonly
   */
  static metadata = Object.freeze({
    type: null,
    label: null,
    /**
     * Physical
     */
    isPhysical: false,
    classAssociation: false,
    supplementLevel: false,
    /**
     * Naturally passive?
     */
    passive: false,
  });

  /**
   * Item default name
   *
   * Called by system override of {@link pf1.documents.ItemPF.defaultName Item.defaultName()}
   *
   * @protected
   * @param {object} options
   * @param {string} options.type
   * @param {string} [options.subType]
   * @returns {string | null}
   */
  static defaultName({ type, subType } = {}) {
    if (subType) return `PF1.Subtypes.Item.${type}.${subType}.one`;
    return null;
  }

  /**
   * @override
   * @hidden
   */
  static defineSchema({ subType, changes = true } = {}) {
    const fields = foundry.data.fields;

    const optional = { required: false };
    const optionalString = { ...optional, nullable: false };
    const optionalObject = { ...optional };
    const optionalArray = { ...optional };

    const nonEmpty = { nullable: false, blank: false };

    return {
      // Common
      tag: new fields.StringField({ ...optionalString }),
      subType: new fields.StringField({ ...nonEmpty, initial: subType }),
      description: new fields.SchemaField(
        {
          value: new fields.HTMLField({ ...optionalString }),
          instructions: new fields.HTMLField({ ...optionalString }),
          summary: new fields.StringField({ ...optionalString }),
        },
        { ...optionalObject },
      ),
      tags: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optionalArray }),
      sources: new fields.ArrayField(new fields.EmbeddedDataField(pf1.models.components.SourceModel), {
        required: false,
      }),

      // Advanced tab
      flags: new fields.SchemaField(
        {
          boolean: new fields.SetField(new fields.StringField({ blank: false, required: true }), { required: false }),
          dictionary: new fields.ObjectField({ required: false }), // TODO: Make this a TOF
        },
        { required: false },
      ),
      scriptCalls: new fields.TypedObjectField(new fields.EmbeddedDataField(pf1.models.components.ScriptCall), {
        required: false,
      }),
      // PF1e-Next declarative Rule Elements (optional array, defaults to [])
      rules: new fields.ArrayField(
        new fields.ObjectField({
          nullable: false,
          validate: (value) => validateRuleElement(value).valid,
          validationError: "must be a valid PF1e-Next Rule Element",
        }),
        {
          ...optionalArray,
          initial: () => [],
        },
      ),

      // Add changes tab schema if item supports it
      ...(changes && pf1.models.fields.factory.changes()),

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
        { ...optionalObject },
      ),
      config: new fields.SchemaField(
        {
          chatSummary: new fields.BooleanField({ ...optional }),
        },
        { ...optional },
      ),
      /**
       * Tracker for pending fragile migrations.
       *
       * Data is lost if these are not committed before alteration.
       */
      _pending: new fields.ObjectField({
        required: false,
        initial: undefined,
      }),
    };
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

    const isMigration = context.pf1?.action === "migration";
    if (isMigration) return;

    // TODO: Make this use metadata
    if (this.isActive && game.user.id === userId) {
      // Simulate toggling a feature or buff on
      if (["buff", "feat"].includes(this.parent.type)) {
        this.parent._executeScriptCalls("toggle", { state: true });
      }
    }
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
    if (context.pf1?.action === "migration") return;

    context.adjustedSize = this.adjustsSize;
    context.adjustedVision = this.adjustsVision;

    if (!changed.system) return;
    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

    if (changed.system && !foundry.utils.isEmpty(this._pending)) {
      // Disallow update if _pending exists and either it's not being deleted, or system isn't being force replaced
      if (!(changed.system._pending instanceof foundry.data.operators.ForcedDeletion) && !(changed.system instanceof foundry.data.operators.ForcedReplacement)) {
        console.error(
          "%s [%s] update prevented due to pending fragile migrations.",
          this.parent.name,
          this.parent.uuid,
        );
        return false;
      }
    }

    // Ensure tag is not invalid
    // TODO: Move this to the field definition
    if (changed.system.tag) {
      changed.system.tag = pf1.utils.createTag(changed.system.tag, { allowUpperCase: true, camelCase: false });
    }

    // Ensure class associations remain in level order
    /** @type {Array<pf1.models.components.LinkModel | undefined>} */
    const supplements = changed.system.links?.supplements;
    if (supplements?.length) {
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
      uses.value = _del;
      uses.maxFormula = _del;
      uses.per = _del;
      uses.rechargeFormula = _del;
    }
  }

  /**
   * Adjust temporary item before creation
   *
   * @abstract
   * @protected
   * @param {pf1.documents.ItemPF} [item] - Temporary document
   * @param {object} [data] - Creation data
   * @param {boolean} [override=false] - Override values even if defined
   */

  static _adjustNewItem(item, data, override = false) {}

  /**
   * Return active state change from data if present
   *
   * This is a hack to allow item-type agnostic active state change detection.
   *
   * @experimental
   * @abstract
   * @internal
   * @param {object} changed
   * @returns {boolean}
   */
  _activeStateChange(changed) {
    return false;
  }

  /**
   * @override
   * @hidden
   * @returns {object}
   */
  static migrateData(source, ...args) {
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
    if (source.tags?.length && typeof source.tags[0] !== "string") {
      source.tags = source.tags.flat();
    }

    // @since PF1 v11
    // Uniform traits
    const traitKeys = ["armorProf", "languages", "weaponProf", "creatureTypes", "creatureSubtypes"];
    for (const key of traitKeys) {
      const trait = source[key];
      if (!trait) continue;
      const update = pf1.migrations.model._migrateAnyTrait(trait);
      if (update) source[key] = update;
    }

    // Class skills Record<string,boolean> to Set<string>
    // @since PF1 v12
    if (typeof source.classSkills === "object" && !Array.isArray(source.classSkills)) {
      source.classSkills = Object.entries(source.classSkills)
        .filter(([_, v]) => v)
        .map(([k]) => k);
    }

    // Change flags
    if (source.changeFlags) {
      // Record<string,boolean> to Set<string>
      // @since PF1 v12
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

      const selections = pf1.migrations.model._migrateAnyTrait(trait);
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

      // Added with PF1 v12
      if (source.uses.autoDeductChargesCost !== undefined) {
        source.uses.cost ??= source.uses.autoDeductChargesCost;
      }
    }

    // @since v11
    if (source.held === "normal") {
      source.held = "1h";
    }

    // @since PF v12
    // Convert ContextNote[] into Record<string,ContextNote>
    if (Array.isArray(source.contextNotes)) {
      const notes = {};
      for (const note of source.contextNotes) {
        pf1.utils.internal.addWithUniqueId(notes, note, 8);
      }
      source.contextNotes = notes;
      foundry.utils.setProperty(source, "_pending.contextNotes", true);
    }

    // @since PF v12
    // Convert ScriptCall[] into Record<string,ScriptCall>
    if (Array.isArray(source.scriptCalls)) {
      const scripts = {};
      for (const script of source.scriptCalls) {
        pf1.utils.internal.addWithUniqueId(scripts, script);
      }
      source.scriptCalls = scripts;
      foundry.utils.setProperty(source, "_pending.scripts", true);
    }

    // @since PF v12
    // Convert Array<Change> to Record<string,Change>
    if (Array.isArray(source.changes)) {
      const changes = {};
      for (const ch of source.changes) {
        ch._id = pf1.utils.internal.addWithUniqueId(changes, ch);
      }
      source.changes = changes;
      foundry.utils.setProperty(source, "_pending.changes", true);
    }

    return super.migrateData(source, ...args);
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
    if (source.changes) {
      if (foundry.utils.isEmpty(source.changes)) {
        delete source.changes;
      }
      else {
        for (const ch of Object.values(source.changes)) {
          pf1.models.components.Change.pruneData(ch);
        }
      }
    }

    // Context notes
    if (foundry.utils.isEmpty(source.contextNotes)) delete source.contextNotes;
    // else data.contextNotes.forEach((cn) => pf1.models.components.ContextNote.pruneData(cn));

    // Script calls
    if (source.scriptCalls) {
      if (foundry.utils.isEmpty(source.scriptCalls)) {
        delete source.scriptCalls;
      }
      else {
        for (const sc of Object.values(source.scriptCalls)) {
          pf1.models.components.ScriptCall.pruneData(sc);
        }
      }
    }

    // Rule Elements (PF1e-Next)
    if (!source.rules?.length) delete source.rules;

    // Sources
    if (source.sources?.length) {
      for (const s of source.sources) pf1.models.components.SourceModel.pruneData(s);
    }
    else {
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

      // Charges pre-migration move
      if (source.links.charges) foundry.utils.setProperty(source, "_pending.charges", source.links.charges);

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
      }
      else if (source.uses.per) {
        delete source.uses.source;

        if (source.uses.value === null) delete source.uses.value;
        if (!source.uses.per) delete source.uses.per;
        if (!source.uses.maxFormula) {
          delete source.uses.maxFormula;
          delete source.uses.value;
        }
        if (!source.uses.rechargeFormula) delete source.uses.rechargeFormula;
      }
      else {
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
    if ("rules" in this.schema.fields) {
      this.rules ??= [];
    }
    if ("changes" in this.schema.fields) {
      this.changes ??= [];
    }
    if ("changeFlags" in this.schema.fields) {
      this.changeFlags ??= new Set();
    }

    if ("alignmentChange" in this.schema.fields) {
      if (this.alignmentChange) {
        this.alignmentChange.priority = 1_000;
      }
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

    if ("dr" in this.schema.fields) this.dr ??= [];
    if ("eres" in this.schema.fields) this.eres ??= [];

    this._prepareTraits();

    this.#addShims();

    Object.defineProperty(this, "_pending", { enumerable: false });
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
        this[key] = new pf1.components.Trait(this[key], labels);
      }
    }
  }

  /**
   * Prepare data dependent on other items
   *
   * Called in actor.prepareDerivedData() when all items are guaranteed to be prepared.
   *
   * @abstract
   */
  _prepareDependentData() {}

  _preparePostChanges() {
    if ("dr" in this.schema.fields) {
      this._updateResistances();
    }
  }

  /**
   * Updates resistances (DR & ER) with processed formulas.
   *
   * @internal
   * @protected
   */
  _updateResistances() {
    const item = this.parent;
    const lazy = {
      _rollData: null,
      get rollData() {
        this._rollData ??= item.getRollData();
        return this._rollData;
      },
    };

    for (const resKey of ["dr", "eres"]) {
      const res = this[resKey];
      if (!res?.length) continue;

      for (const e of res) {
        if (e.formula) {
          const roll = RollPF.safeRollSync(
            e.formula,
            lazy.rollData,
            { formula: e.formula, item: this, entry: e },
            { suppressError: !this.isOwner },
          );
          e.amount = roll.total;
        }
        else {
          e.amount = 0;
        }
      }
    }
  }

  /**
   * Finalize data after actor and other items are ready.
   *
   * Called at end of Item#prepareDerivedData() which is after TypeDataModel#prepareDerivedData()
   *
   * @abstract
   * @internal
   */
  _finalizeData() {}

  /**
   * Prepare virtual changes
   *
   * @abstract
   * @protected
   * @category Changes
   * @param {pf1.models.components.Change[]} changes
   */
  _prepareChanges(changes) {}

  /**
   * Update max uses
   *
   * @internal
   * @param rollData
   */
  _updateMaxUses(rollData) {
    const { uses } = this;

    // No charges? No charges!
    if (!uses?.per) return;

    // Do not evaluate inherited charges
    if (uses.source) return;

    const item = this.parent;

    const maxFormula = uses.maxFormula;
    if (uses.per === "single") {
      uses.max = 1;
    }
    else if (!maxFormula) {
      uses.max = null;
      return;
    }

    let isDeterministic;
    try {
      isDeterministic = Roll.parse(maxFormula).every((t) => t.isDeterministic);
    }
    catch (err) {
      console.error("Invalid max uses formula:", { formula: maxFormula, item }, err);
      uses.max = null;
      return;
    }

    if (!isDeterministic) {
      uses.max = null;
      const msg = _loc("PF1.Warning.NoDiceAllowedInFormula", {
        formula: maxFormula,
        context: _loc("PF1.Charge.many"),
      });
      ui.notifications.warn(msg, { console: false });
      console.warn(msg, item);
      return;
    }

    rollData ??= item.getRollData();
    const roll = RollPF.safeRollSync(
      maxFormula,
      rollData,
      { formula: maxFormula, item: item },
      { suppressError: !this.isOwner },
    );
    uses.max = roll.total;

    // Update any items inheriting our charges
    const linked = item.getLinkedItemsSync("charges");
    for (const item of linked) {
      item.system._updateInheritedCharges?.(item);
    }
  }

  /**
   * Update Charge Linking
   *
   * @internal
   */
  _updateChargeLinking() {
    const item = this.parent;
    if (!item.links) return; // Initialization has not happened

    if (!("uses" in this.schema.fields)) return;

    // Don't bother with charge linking if not on actor
    if (!item.actor) return;

    // Linking disabled
    if (!this.uses.source?.length) return;

    const chargeSource = item.links.charges;
    if (chargeSource) {
      this._updateInheritedCharges(chargeSource);
    }
    else {
      console.warn('%s has invalid charge linking to "%s"\nUUID: %s', item.name, this.uses.source, item.uuid);
    }
  }

  /**
   * Update this item's charges based on provided item.
   *
   * @internal
   * @param {pf1.documents.ItemPF} source - Charge source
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
   * Called by {@link pf1.documents.ItemPF.getLabels()}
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
   * Get full description.
   *
   * @abstract
   * @param {object} options - Item type dependant options for rendering the description.
   * @param {boolean} [options.chatcard=false] - Instruct template to render chat card in mind.
   * @param {object} [options.data={}] - Template data for rendering
   * @param {object} [options.rollData] - Roll data for transforming description
   * @param {boolean} [options.header] - Include header if such exists.
   * @param {boolean} [options.body] - Include main description body if such exists.
   * @param {boolean} [options.identified] - Enforce identified description retrieval
   * @param {string} [options.actionId] - Action ID
   * @param {boolean} [options.isolated] - Passed to {@link _getDescriptionData}
   * @param {boolean} [options.placeholder] - Include placeholder for no description
   * @param {boolean} [options.container] - Include containing elements.
   * @returns {Promise<string>} - Full description.
   */
  async getDescription({
    chatcard = false,
    data = {},
    actionId,
    rollData,
    header = true,
    body = true,
    isolated = false,
    identified = false,
    placeholder = true,
    container = true,
  } = {}) {
    let bodyContent = "";

    if (body) {
      bodyContent = this.description.value;
      if (!bodyContent?.length) {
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

    return bodyContent;
  }

  /**
   * DataModel specific roll data
   *
   * @abstract
   * @param {object} options - Options
   */
  getRollData(options = {}) {
    options.cache ??= true;
    options.refresh ??= false;

    // Shallow copy to prevent cache mutation
    const result = { ...this.parent.actor?.getRollData(options) };

    if (options.refresh || !result.item)
      result.item = pf1.utils.deepClone(this);

    // Add @class
    if ("class" in this.schema.fields) {
      if (this.class) result.class = result.classes?.[this.class];
    }

    if ("flags" in this.schema.fields) {
      // Add dictionary flag
      result.item.dFlags = this.flags.dictionary;
      result.item.bFlags = {};
      for (const bFlag of this.flags.boolean) {
        result.item.bFlags[bFlag] = true;
      }
    }

    return result;
  }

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
    if (this.uses.cost?.length) return this.uses.cost;
    return "1";
  }

  /**
   * Add charges as the item model understands them.
   *
   * Negative values are valid.
   *
   * @category User
   * @param {number} value - The amount of charges to add.
   * @returns {ReturnType<typeof this.parent.update> | Promise<void>} - Updated document or undefined if no update is possible.
   */
  async addCharges(value = 0) {
    if (value === 0) return;

    if ("uses" in this.schema.fields) {
      return this.parent.update({ "system.uses.value": this.uses.value + value });
    }
  }

  /**
   * Recharges item's uses, if any.
   *
   * @param {object} options - Options
   * @param {"round" | "minute" | "hour" | "day" | "week" | "any"} [options.period="day"] Recharge period. Use "any" to ignore item's configuration.
   * @param {boolean} [options.exact=false] - Use exact time period. Otherwise "week" for example will also recharge items with "day" period.
   * @param {number} [options.value] - Recharge to specific value, respecting maximum and minimum bounds.
   * @param {boolean} [options.maximize=false] - Recharge to full regardless of recharge formula.
   * @param {boolean} [options.commit=true] - Commit update directly. If false, returns the update data instead.
   * @param {object} [options.rollData] - Roll data instance to use for formulas.
   * @param {object} [options.context] - Update context
   * @returns {ReturnType<pf1.documents.ItemPF["update"]> | Promise<object | void>} - Promise for the update, update data object, or undefined (no update needed).
   */
  async recharge({ value, period = "day", exact = false, maximize = false, commit = true, rollData, context } = {}) {
    const updateData = {};

    await this._recharge(updateData, { value, period, exact, maximize, rollData, context });

    // Cancel empty update
    if (foundry.utils.isEmpty(updateData)) return;

    if (commit) return this.parent.update({ system: updateData }, context);
    return { system: updateData };
  }

  /**
   * @abstract
   * @protected
   * @param updateData
   * @param options
   */
  async _recharge(updateData, options) {
    await this._rechargeUses(updateData, options);
  }

  /**
   * Recharge item uses
   *
   * {@inheritDoc recharge}
   *
   * @protected
   * @param {object} updateData
   * @param {object} options - Options
   * @param {number} [options.value] - Set charges to specific value
   * @param {string} [options.period] - Recharge only if it matches this time period
   * @param {boolean} [options.exact] - Match only exact time period
   * @param {boolean} [options.maximize] - Maximize instead of using recharge formula
   * @param {object} [options.rollData] - Roll data instance
   * @returns {Promise<object | undefined>} - Update data or undefined if no update is necessary.
   */
  async _rechargeUses(updateData, { value, period, exact, maximize, rollData } = {}) {
    if (!("uses" in this.schema.fields)) return; // Not in schema
    if (!this.uses.per) return; // Unlimited uses, recharging meaningless

    // Cancel if charges are managed by different item.
    if (this.parent.links.charges) return;

    // No update when period does not match usage
    if (["charges", "single"].includes(this.uses.per)) {
      // Only charge if time period is any
      if (period !== "any") return;
    }
    else if (pf1.config.limitedUsePeriodOrder.includes(period) && !exact) {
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
      }
      else {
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
      foundry.utils.setProperty(updateData, "uses.value", value);
    }
  }

  // GETTERS

  /**
   * Is this item usable at base level, disregarding per-action details (such as `alwaysUsable`).
   *
   * The item may still fail to be able to be used, but this is only giving an easy check if there's even any point to try.
   *
   * @remarks
   * - `action.alwaysUsable` easily overrides what this says.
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
    return this.isActive;
  }

  /**
   * Set item's active state.
   *
   * @abstract
   * @param {boolean} active - Active state
   * @param {object} [context] - Optional update context
   * @throws {Error} - If item does not support the operation.
   * @returns {Promise<this>} - Update promise if item type supports the operation.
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
   *
   * @returns {booolean}
   */
  static get isPhysical() {
    return false;
  }

  /**
   * @experimental
   *
   * @returns {object}
   */
  get capabilities() {
    return {};
  }

  /**
   * Aura strength as number from 0 to 4.
   *
   * @see {@link pf1.config.auraStrengths}
   *
   * @type {number}
   */
  get auraStrength() {
    const cl = this.effectiveCL ?? 0;
    if (cl < 1) {
      return 0;
    }
    else if (cl < 6) {
      return 1;
    }
    else if (cl < 12) {
      return 2;
    }
    else if (cl < 21) {
      return 3;
    }
    return 4;
  }

  /* ----- Description ----- */

  /**
   * Description Data
   *
   * Required to be async due to spell associated class map building.
   *
   * @protected
   * @param {object} options - Additional options
   * @param {object} [options.rollData] - Roll data instance
   * @param {boolean} [options.isolated] - Include extra data to reflect it not being so easily available in context.
   * @param {string} [options.actionId] - ID of an action. Default action is used if undefined.
   * @returns {Promise<object>} - Description context data
   */
  async _getDescriptionData(options = {}) {
    const context = { system: this };

    const action = this.parent.actions.get(options.actionId) ?? this.parent.defaultAction;
    options.rollData ??= action?.getRollData() ?? this.parent.getRollData();

    context.rollData = options.rollData;
    context.labels = this.parent.getLabels(options);

    // Attack data, for attacks and weapons primarily
    if (!action) return context;

    const fullInfo = game.user.isGM ? true : (this.identified ?? true);

    context.action = {
      hasAttack: action.hasAttack,
      hasRange: action.hasRange,
      hasDamage: action.hasDamage,
      unit: undefined,
    };

    context.action.unit = pf1.settings.distance.metric
      ? pf1.config.measureUnitsShort.m
      : pf1.config.measureUnitsShort.ft;

    if (action.hasDamage) {
      const firstDamage = action.damage?.parts?.[0]?.formula;
      // Spoof sizeRoll() to work based on weapon size instead of actor size
      /** @type {keyof pf1.config.actorSizes} */
      const sizeKey = this.size || "med";
      context.action.size = pf1.config.actorSizes[sizeKey] || pf1.config.actorSizes.med;

      context.action.damage = pf1.utils.formula.simplify(firstDamage || "0", {
        ...options.rollData,
        size: pf1.utils.Size.getIndex(sizeKey),
      });

      const critMult = action?.ability?.critMult || 1;
      const critRange = action.critRange;
      if (critMult > 1 && critRange > 0) {
        if (critRange === 20) context.action.critical = `×${critMult}`;
        else context.action.critical = `${critRange}-20/×${critMult}`;
      }

      const damageTypes = fullInfo
        ? action.damage?.parts?.flatMap((part) => part.parsed.all.map((t) => t.name || t))
        : (action.damage?.parts?.[0].parsed.all.map((t) => t.name || t) ?? []);

      context.action.damageTypes = pf1.utils.i18n.join(damageTypes);
    }

    // Range
    if (action.hasRange) {
      const isMeleeOrReach = ["melee", "reach"].includes(action.range?.units);

      // HTML is generated here as otherwise it would not be able to be enriched thus
      // TODO: Use `@Distance` to format it on demand?

      if (isMeleeOrReach) context.action.range = '<span class="value">–</span>';
      else if (["ft"].includes(action.range?.units)) {
        const range = action.getRange({ single: true });
        if (range) {
          const distance = `<span class="value">${range}</span>`;
          const units = `<span class="unit">${context.action.unit}</span>`;
          context.action.range = _loc("PF1.Range.Format", { distance, units });
        }
      }

      if (!isMeleeOrReach) {
        const minRange = action.getRange({ type: "min", rollData: options.rollData });
        if (minRange > 0) {
          const distance = `<span class="value">${minRange}</span>`;
          const units = `<span class="unit">${context.action.unit}</span>`;
          context.action.rangeMin = _loc("PF1.Range.MinFormat", { distance, units });
        }
      }
    }

    if (action.ammo.type && action.ammo.cost) {
      const ammo = this.ammo ?? {};
      const misfire = ammo.misfire || 0;
      const capacity = ammo.capacity || 0;
      context.action.ammo = {
        misfire: misfire > 1 ? `1–${misfire}` : (misfire > 0 ? misfire : null),
        capacity: capacity > 0 ? capacity : "–",
        enabled: misfire > 0 || capacity > 0,
        radius: pf1.utils.convertDistance(ammo.explode || 0)[0],
        radiusUnit: pf1.settings.distance.metric ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft,
      };
    }

    return context;
  }

  /* ----- Chat Cards ----- */

  /**
   * Generates {@link ChatData} for this item, either in a default configuration or for a specific action.
   *
   * @protected
   * @param {object} [options] - Options affecting how descriptions are enriched.
   * @param {boolean} [options.chatcard=false] - Is this actually for chat card.
   * @param {boolean} [options.extended=false] - Include extended information that may not be useful in all circumstances.
   * @param {string} [options.actionId] - The ID of an action on this item to generate chat data for, defaults to {@link pf1.documents.ItemPF.defaultAction}
   * @param {object} [options.rollData] - Defaults to {@link pf1.models.components.Action#getRollData}/{@link pf1.documents.ItemPF.getRollData}.
   * @param {boolean} [options.interactive=false] - Was this from user interaction (allowing farther interactions)
   * @param {boolean} [options.body] - Include main description
   * @param {boolean} [options.header] - Include header if it exists
   * @param {boolean} [options.footer] - Include footer if it exists
   * @returns {Promise<ChatData>} The chat data for this item (+action)
   */
  async getChatData({
    chatcard = false,
    actionId = null,
    rollData,
    extended = false,
    interactive = false,
    body = true,
    header = true,
    footer = true,
  } = {}) {
    const action = actionId ? this.parent.actions.get(actionId) : this.parent.defaultAction;

    rollData ??= action ? action.getRollData() : this.parent.getRollData();
    const actionData = rollData.action ?? action ?? {};

    const labels = this.parent.getLabels({ actionId, rollData });

    const generalProps = [];

    /** @type {ChatData} */
    const context = {
      properties: [
        {
          id: "common",
          header: _loc("PF1.InfoShort"),
          value: generalProps,
          css: "common-notes",
        },
      ],
      action,
      item: this,
      rollData,
      labels,
    };

    const descriptionOptions = {
      chatcard,
      rollData,
      header: false,
      footer: false,
      body: false,
      isolated: extended,
      identified: true,
    };

    context.summaryOnly = chatcard === true && this.config?.chatSummary === true && extended !== true;
    // TODO: Enrich?
    context.summary = this.description?.summary;

    // Normal description
    if (!context.summaryOnly) {
      // Rich text descriptions
      if (body) {
        context.identifiedDescription = await this.getDescription({
          ...descriptionOptions,
          rollData,
          body: true,
          header: false,
          footer: false,
        });
        context.unidentifiedDescription = this.description.unidentified;
      }

      if (header) {
        context.headerDescription = await this.getDescription({
          ...descriptionOptions,
          rollData,
          header: true,
          body: false,
        });
      }
      if (footer) {
        context.footerDescription = await this.getDescription({
          ...descriptionOptions,
          rollData,
          footer: true,
          body: false,
        });
      }
    }

    context.isIdentified = this.identified ?? true;
    context.showIdentified = this.showIdentified !== false;
    context.description = context.showIdentified ? context.identifiedDescription : context.unidentifiedDescription;
    context.actionDescription = actionData.description;

    // General equipment properties

    if (chatcard !== true) {
      if (labels.subType && labels.childTypeDistinct !== true) generalProps.push({ text: labels.subType });
      if (labels.childType) generalProps.push({ text: labels.childType });
    }

    if (this.showIdentified !== false) {
      if (labels.activation) {
        if (foundry.utils.isEmpty(this.actions) && this.constructor.metadata?.passive === true) {
          // Omit
        }
        else {
          generalProps.push({ text: labels.activation, id: "activation" });
        }
      }

      // Range
      if (action?.hasRange && !pf1.const.indefiniteRanges.has(actionData.range?.units)) {
        const range = action.getRange({ type: "max", rollData }),
          units = actionData.range.units === "mi" ? "mi" : "ft";

        if (range > 0) {
          const distanceValues = pf1.utils.convertDistance(range, units);
          // TODO: Display range increment and max range instead of just the latter when max increment is higher than 1
          const rangeLabel = _loc("PF1.MaxRangeNote", { distance: range, units: distanceValues[1] });
          generalProps.push({ text: rangeLabel });
        }
      }

      // Add Difficulty Class (DC) label
      if (labels.save) {
        generalProps.push({ text: labels.save });
        const saveDesc = actionData.save?.description;
        if (saveDesc) generalProps.push({ text: saveDesc });
      }

      // Duration
      if (actionData?.duration) {
        let duration;
        if (actionData.duration.units === "spec") {
          duration = actionData.duration.value;
        }
        else if (!pf1.const.indefiniteDurations.has(actionData.duration.units)) {
          const roll = await RollPF.safeRoll(actionData.duration.value || "0", rollData, undefined, undefined, {
            allowInteractive: interactive,
          });
          const value = roll.total;
          duration = [value, pf1.config.timePeriods[actionData.duration.units]].filterJoin(" ");
        }
        if (duration) generalProps.push({ text: duration });
      }

      // Enhancement Bonus
      const enhBonus = actionData.enh?.value ?? rollData.item.enh ?? 0;
      if (enhBonus > 0) {
        generalProps.push({ text: _loc("PF1.Enhancement.Inline", { bonus: enhBonus }) });
      }
    }

    const usesPer = this.uses?.per;
    if (usesPer && this.showIdentified !== false) {
      const isSingleUse = usesPer === "single";

      // No charges for single-use physical items, but quantity instead
      if (isSingleUse && this.isPhysical) {
        generalProps.push({ text: `${_loc("PF1.Quantity")}: ${this.quantity}` });
      }
      else if (this.isCharged) {
        const charges = this.charges;
        if (Number.isFinite(charges)) {
          const max = this.maxCharges;
          // Finite max charges
          if (Number.isFinite(max) && !isSingleUse) {
            generalProps.push({ text: `${_loc("PF1.Charge.many")}: ${charges}/${max}` });
          }
          // Infinite max charges
          else {
            generalProps.push({ text: `${_loc("PF1.Charge.many")}: ${charges}` });
          }
        }
      }
    }

    const harmless = actionData.save?.harmless;
    if (harmless) generalProps.push({ text: _loc("PF1.Harmless") });

    return context;
  }

  /* ----- Active Effects ----- */

  /**
   * Augment Effect Data
   *
   * @experimental
   * @abstract
   * @param {object} createData
   * @param {object} options
   * @param {object} options.rollData
   */
  _augmentEffectData(createData, options) {}

  /* ----- Changes ----- */

  /**
   * Item model specific conditional targets.
   *
   * @abstract
   * @param {Record<string, object>} results - Key to target mapping.
   */
  getConditionalTargets(results) {}

  /**
   * @experimental
   * @param {string[]} subject - Subject
   * @param {number | string} value - New value
   * @returns {ReturnType<pf1.documents.ItemPF["update"]> | null} - Result of an update or null if subject was not matched
   */
  _updateIndirect(subject, value) {
    if (subject.length === 1 && subject[0] === "uses") {
      return this.addCharges(value - this.charges);
    }

    return null;
  }

  /**
   * Display the chat card for an Item as a message in chat
   *
   * @category User
   * @param {object} [messageData={}] - Optional data that will be merged into the message data.
   * @param {object} [options=[]] Additional options.
   * @param {pf1.documents.TokenDocumentPF} [options.token] Relevant token if any.
   * @returns {Promise<pf1.documents.ChatMessagePF | void>} Chat message instance if one was created.
   */
  async displayCard(messageData = {}, { token } = {}) {
    const actor = this.parent.actor;
    if (actor && !actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    // Basic template rendering data
    token ??= actor?.token;

    // @deprecated
    if (messageData.rollMode) {
      foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of messageMode", {
        since: "PF1 v12",
        until: "PF1 v13",
      });
      messageData.messageMode ||= Roll._mapLegacyRollMode(messageData.rollMode);
    }

    messageData.messageMode ||= game.settings.get("core", "messageMode");

    const action = this.parent.defaultAction;
    const rollData = action?.getRollData() ?? this.parent.getRollData();

    // HBS context for content
    const templateData
      = (await this.getChatData?.({
        chatcard: true,
        rollData,
        extended: true,
        interactive: true,
        footer: false,
        header: false,
        body: false,
      })) ?? {};

    templateData.item = this.parent;
    templateData.actor = actor;

    const enrichOptions = {
      rollData,
      secrets: this.parent.isOwner,
      relativeTo: actor,
      embeds: false,
    };

    const identified = this.isIdentified;

    // If the item was unidentified, store data for GM info box containing identified info
    const system = {
      item: {
        identified,
        id: this.parent.id,
      },
    };

    if (identified === false) {
      const name = this.parent._source.name;
      templateData.name = name;
      system.item.name = name;
      // TODO: Remove storage of description? Use @Embed instead
      // It should not be relevant after the item is deleted and the description can be fetched from the item.
      system.item.description = await CONFIG.ux.TextEditor.enrichHTML(
        templateData.identifiedDescription,
        enrichOptions,
      );
    }
    else {
      templateData.name = this.parent.name;
    }

    // Add combat info
    if (game.combat) {
      system.combat = game.combat.id;

      const combatProps = [];
      // Add round info
      combatProps.push({ text: _loc("PF1.Card.Combat.Round", { round: game.combat.round }) });

      templateData.properties.push({
        header: _loc("PF1.Card.Combat.Header"),
        value: combatProps,
        css: "combat-properties",
      });
    }

    // Basic chat message data
    messageData = foundry.utils.mergeObject(
      {
        type: "item",
        system,
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
        speaker: ChatMessage.getSpeaker({ actor, token }),
        flags: {
          core: {
            canPopout: true,
          },
        },
      },
      messageData,
    );

    const hookData = {
      template: "systems/pf1-next/templates/chat/items/item-card.hbs",
      templateData,
      msgData: messageData,
      get chatData() {
        foundry.utils.logCompatibilityWarning("chatData is deprecated in pf1DisplayCard hook in favor of msgData", {
          since: "PF1 v12",
          until: "PF1 v13",
        });
        return this.msgData;
      },
      set chatData(v) {
        foundry.utils.logCompatibilityWarning("chatData is deprecated in pf1DisplayCard hook in favor of msgData", {
          since: "PF1 v12",
          until: "PF1 v13",
        });
        this.msgData = v;
      },
    };

    if (pf1.utils.internal.callOldHook("pf1DisplayCard", "pf1.item.card.configure", true, this.parent, hookData) === false) return;
    if (Hooks.call("pf1.item.card.configure", this.parent, hookData) === false) return;

    // Create the chat message
    const content = await foundry.applications.handlebars.renderTemplate(hookData.template, templateData);
    messageData.content = await CONFIG.ux.TextEditor.enrichHTML(content, enrichOptions);

    // Prevent IC message mode
    if (messageData.messageMode === pf1.const.messageMode.ic)
      messageData.messageMode = pf1.const.messageMode.public;

    ChatMessage.applyMode(messageData, messageData.messageMode);

    return ChatMessage.create(messageData);
  }
}
