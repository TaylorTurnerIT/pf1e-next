import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

/**
 * Base Item Model
 *
 * Datamodel expressing common elements to all items.
 */
export class BaseItemModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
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
      contextNotes: new fields.ArrayField(new fields.EmbeddedDataField(pf1.components.ContextNote), {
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

      // ER/DR
      ...pf1.models.fields.factory.resistances(),
      di: new fields.SetField(new fields.StringField({ blank: false }), { required: false }), // damage immunities
      dv: new fields.SetField(new fields.StringField({ blank: false }), { required: false }), // damage vulnerabilities
      ci: new fields.SetField(new fields.StringField({ blank: false }), { required: false }), // condition & effect immunities

      // Advanced tab
      flags: new fields.SchemaField(
        {
          boolean: new fields.ObjectField({ required: false }), // TODO: Make this a SetField
          dictionary: new fields.ObjectField({ required: false }), // TODO: Make this a TOF
        },
        { required: false }
      ),
      // TODO: Convert to TOF
      scriptCalls: new fields.ArrayField(new fields.EmbeddedDataField(pf1.components.ItemScriptCall), {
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
   * Parent datamodel (item document) migration
   *
   * AVOID USING THIS
   *
   * @abstract
   * @param {object} _source - Document source data
   */
  static migrateParentData(_source) {}

  /** @override */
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
      const bFlags = source.flags.boolean;
      if (Array.isArray(bFlags)) {
        source.flags.boolean = {};
        for (const flag of bFlags) {
          source.flags.boolean[flag] = true;
        }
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

    return super.migrateData(source);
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
    if (!source.contextNotes?.length) delete source.contextNotes;
    //else data.contextNotes.forEach((cn) => pf1.components.ContextNote.pruneData(cn));

    // Script calls
    if (source.scriptCalls?.length) {
      for (const sc of source.scriptCalls) pf1.components.ItemScriptCall.pruneData(sc);
    } else {
      delete source.scriptCalls;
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

    if (!source.actions?.length) delete source.actions;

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
    if (source.alignmnents) {
      for (const [key, value] of Object.entries(source.alignmnents)) {
        if (value !== true) delete source.alignmnents[key];
      }
      if (foundry.utils.isEmpty(source.alignmnents)) delete source.alignmnents;
    }

    if (source.ammo) {
      // Delete undefined data blocking deletion of the empty object
      for (const [key, value] of Object.entries(source.ammo)) {
        if (value === undefined) delete source.ammo[key];
      }
      if (foundry.utils.isEmpty(source.ammo)) delete source.ammo;
    }

    if (source.config) {
      if (source.config.chatSummary === false) delete source.config.chatSummary;
      if (foundry.utils.isEmpty(source.config)) delete source.config;
    }

    if (source.masterwork === false) delete source.masterwork;
  }

  /** @override */
  prepareBaseData() {
    // Initialize values if missing. Done here instead of the datamodel to avoid unnecessary storage of the initial value.
    this.description ??= {};
    this.description.value ??= "";
    this.description.instructions ??= "";
    this.description.summary ??= "";
    this.flags ??= {};
    this.links ??= {};
    this.links.children ??= [];
    this.links.supplements ??= [];
    this.classSkills ??= new Set();

    this.tags ??= new Set();
    this.sources ??= [];
    this.contextNotes ??= [];
    this.scriptCalls ??= [];
    this.changes ??= [];
    this.languages ??= new Set();
    this.weaponProf ??= new Set();
    this.armorProf ??= new Set();
    this.creatureTypes ??= new Set();
    this.creatureSubtypes ??= new Set();

    if ("material" in this.schema.fields) {
      this.material ??= {};
      this.material.normal ??= {};
      this.material.normal.custom ??= false;
      this.material.addon ??= new Set();
    }
    if ("alignments" in this.schema.fields) {
      this.alignmnents ??= {};
    }

    this.changeFlags ??= new Set();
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
}
