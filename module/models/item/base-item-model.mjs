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
      // TODO: Convert to SetField once all items are models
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
      ...pf1.models.item.factory.resistances(),
      // TODO: Convert to SetField once all items are models
      di: new fields.ArrayField(new fields.StringField({ blank: false }), { required: false }), // damage immunities
      dv: new fields.ArrayField(new fields.StringField({ blank: false }), { required: false }), // damage vulnerabilities
      ci: new fields.ArrayField(new fields.StringField({ blank: false }), { required: false }), // condition & effect immunities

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

  /** @override */
  static migrateData(source) {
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

    // @since PF1 v9
    // Flatten tuple tags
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

    // @since ??
    // Dwarf-like encumbrance to distinct no medium/heavy encumbrance
    if (source.changeFlags) {
      if (source.changeFlags.noEncumbrance) {
        source.changeFlags.noMediumEncumbrance ??= true;
        source.changeFlags.noHeavyEncumbrance ??= true;
      }
    }

    // @since PF1 vNEXT
    if (typeof source.classSkills === "object" && !Array.isArray(source.classSkills)) {
      source.classSkills = Object.entries(source.classSkills)
        .filter(([_, v]) => v)
        .map(([k]) => k);
    }

    // @since PF1 vNEXT
    if (source.changeFlags && !Array.isArray(source.changeFlags)) {
      const flags = new Set();
      for (const [k, v] of Object.entries(source.changeFlags)) {
        if (!v) continue;
        flags.add(k);
      }
      source.changeFlags = [...flags];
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
      } else {
        delete source.uses.source;

        if (source.uses.value === null) delete source.uses.value;
        if (!source.uses.per) delete source.uses.per;
        if (!source.uses.maxFormula) {
          delete source.uses.maxFormula;
          delete source.uses.value;
        }
        if (!source.uses.rechargeFormula) delete source.uses.rechargeFormula;
        if (!source.uses.autoDeductChargesCost) delete source.uses.autoDeductChargesCost;
      }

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

    if (source.ammo) {
      if (foundry.utils.isEmpty(source.ammo)) delete source.ammo;
    }

    if (source.config) {
      if (source.config.chatSummary === false) delete source.config.chatSummary;
      if (foundry.utils.isEmpty(source.config)) delete source.config;
    }
  }

  /** @override */
  prepareBaseData() {
    // Initialize values if missing. Done here instead of the datamodel to avoid unnecessary storage of the initial value.
    this.description ??= {};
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
