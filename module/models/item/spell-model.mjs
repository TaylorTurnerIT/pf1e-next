import { ActionItemModel } from "./action-item-model.mjs";

/**
 * Validates key to be slug-like
 *
 * @param {string} key
 */
function isSlug(key) {
  return pf1.utils.createTag(key, { camelCase: true }) === key;
}

/**
 * Validates key to be a slug
 *
 * @param {string} key
 */
function validateSlug(key) {
  if (!isSlug(key)) {
    throw new Error("Class ID must be a basic slug");
  }
}

/**
 * Validates key to be safe alphanumerical
 *
 * @param {*} key
 */
function validateKey(key) {
  if (!/^[a-z][a-z0-9\s]+$/i.test(key)) {
    throw new Error("Key must not contain special characters");
  }
}

export class SpellModel extends ActionItemModel {
  static defineSchema() {
    const fields = foundry.data.fields;

    const optional = { required: false, initial: undefined };

    const schema = {
      ...super.defineSchema(),
      learnedAt: new fields.SchemaField(
        {
          class: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            }
          ),
          domain: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            }
          ),
          subDomain: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            }
          ),
          elementalSchool: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            }
          ),
          bloodline: new fields.TypedObjectField(
            new fields.NumberField({ integer: true, min: 0, nullable: false, required: true }),
            {
              ...optional,
              validateKey,
            }
          ),
        },
        { ...optional }
      ),
      level: new fields.NumberField({ min: 0, integer: true, nullable: false, initial: 1, required: true }),
      clOffset: new fields.NumberField({ integer: true, ...optional }),
      slOffset: new fields.NumberField({ integer: true, ...optional }),
      school: new fields.StringField({ blank: false, required: true, initial: "uni" }),
      subschool: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      descriptors: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
      components: new fields.SchemaField({
        value: new fields.StringField({ ...optional }),
        verbal: new fields.BooleanField({ ...optional }),
        somatic: new fields.BooleanField({ ...optional }),
        thought: new fields.BooleanField({ ...optional }),
        emotion: new fields.BooleanField({ ...optional }),
        material: new fields.BooleanField({ ...optional }),
        focus: new fields.BooleanField({ ...optional }),
        divineFocus: new fields.NumberField({ min: 0, integer: true, ...optional }),
      }),
      materials: new fields.SchemaField(
        {
          value: new fields.StringField({ ...optional }),
          focus: new fields.StringField({ ...optional }),
          gpValue: new fields.NumberField({ min: 0, ...optional }),
        },
        { ...optional }
      ),
      spellbook: new fields.StringField({ ...optional }),
      preparation: new fields.SchemaField(
        {
          value: new fields.NumberField({ integer: true, min: 0, ...optional }),
          max: new fields.NumberField({ integer: true, min: 0, ...optional }),
        },
        { ...optional }
      ),
      uses: new fields.SchemaField(
        {
          cost: new pf1.models.fields.FormulaField({ ...optional }),
        },
        { ...optional }
      ),
      atWill: new fields.BooleanField({ ...optional }),
      sr: new fields.BooleanField({ ...optional }),
      domain: new fields.BooleanField({ ...optional }),
      slotCost: new fields.NumberField({ integer: true, min: 0, ...optional }),
      spellPoints: new fields.SchemaField(
        {
          cost: new pf1.models.fields.FormulaField(),
        },
        { ...optional }
      ),
      // Additional Configs
      clCheck: new fields.BooleanField({ ...optional }),
    };

    // Spells don't have the following
    delete schema.subType;
    delete schema.tag;

    return schema;
  }

  static migrateData(source) {
    // Since 2023-01-05
    if (source.uses) {
      const toggle = source.uses.autoDeductCharges;
      if (toggle !== undefined) {
        // Mimic old setting by setting cost to 0
        if (toggle === false) {
          source.uses.cost ??= "0";
        }
      }
      // Special handling for cantrips if the above didn't match
      else if (source.level === 0) {
        const defaultAction = source.actions?.[0];
        // Check for presence of obsoleted autoDeductCharges in first action
        if (defaultAction?.uses?.cost === true) {
          source.uses.cost ??= "0";
        }
      }
    }

    // Migrates the weird .shortDescription back to .description.value
    // Added with PF1 v10
    if (source.shortDescription?.length) {
      // If description.value exists, it's the older oversized pre-rendered version that is unwanted
      source.description ??= {};
      source.description.value = source.shortDescription;
    }

    // Convert .types string to .descriptors array
    if (source.types?.length) {
      const descriptors = source.types
        .split(",")
        .flatMap((x) => x.split(";"))
        .filter(Boolean)
        .map((x) => x.trim());

      const value = [];
      const custom = [];
      const entries = Object.entries(pf1.config.spellDescriptors);
      for (const desc of descriptors) {
        const exists = entries.find(
          ([k, v]) => desc.toLowerCase() === k.toLowerCase() || desc.toLowerCase() === v.toLowerCase()
        );
        if (exists) {
          value.push(exists[0]);
        } else {
          custom.push(desc);
        }
      }

      source.descriptors = [...new Set([...value, ...custom])];
    }

    // Subschool string to string[]
    if (typeof source.subschool === "string") {
      // Split current custom string into options
      const customSubschools = source.subschool
        .split(",")
        .flatMap((x) => x.split(";"))
        .map((x) => x.trim())
        .filter(Boolean);

      // Attempt to parse custom entries
      const values = [];
      const entries = Object.entries(pf1.config.spellSubschools);
      for (const subschool of customSubschools) {
        for (const [ssId, ssLabel] of entries) {
          if (subschool in pf1.config.spellSubschools) {
            values.push(ssId);
            break;
          }
          const re = new RegExp(ssLabel, "i");
          if (re.test(subschool)) {
            values.push(ssId);
            break;
          }
        }
        values.push(subschool);
      }

      source.subschool = [...new Set(values)];
    }

    // .preparation.autoDeductCharges:bool to .uses.autoDeductChargesCost:number
    // @since ??
    if (source.preparation?.autoDeductCharges === false) {
      source.uses ??= {};
      source.uses.cost ??= "0";
    }

    return super.migrateData(source);
  }

  /** @override */
  prepareBaseData() {
    super.prepareBaseData();

    this.slotCost ??= 1;
    this.atWill ??= false;
    this.sr ??= true;
    this.domain ??= false;

    this.preparation ??= {};

    this.subschool ??= new Set();
    this.descriptors ??= new Set();

    this.preparation ??= {};
    this.preparation.value ??= 0;
    this.preparation.max ??= 0;
  }

  /** @inheritDoc */
  static pruneData(source) {
    super.pruneData(source);

    if (!source.spellbook) delete source.spellbook;
    if (source.domain === false) delete source.domain;

    if (source.atWill === false) delete source.atWill;
    if (source.sr === true) delete source.sr;

    if (!source.slOffset) delete source.slOffset;
    if (!source.clOffset) delete source.clOffset;
    if (source.slotCost === 1) delete source.slotCost;

    if (source.components) {
      if (source.components.emotion === false) delete source.components.emotion;
      if (source.components.thought === false) delete source.components.thought;
      if (source.components.focus === false) delete source.components.focus;

      if (!source.components.divineFocus) delete source.components.divineFocus;

      if (source.components.material === false) delete source.components.material;
      if (source.components.somatic === false) delete source.components.somatic;
      if (source.components.verbal === false) delete source.components.verbal;

      if (!source.components.value) delete source.components.value;

      if (foundry.utils.isEmpty(source.components)) delete source.components;
    }

    if (source.materials) {
      if (!source.materials.value) delete source.materials.value;
      if (!source.materials.gpValue) delete source.materials.gpValue;
      if (!source.materials.focus) delete source.materials.focus;
      if (foundry.utils.isEmpty(source.materials)) delete source.materials;
    }

    if (source.descriptors?.length === 0) delete source.descriptors;
    if (source.subschool?.length === 0) delete source.subschool;

    if (source.preparation) {
      if (!source.preparation.max) delete source.preparation.max;
      if (!source.preparation.value) delete source.preparation.value;
      if (foundry.utils.isEmpty(source.preparation)) delete source.preparation;
    }

    if (source.learnedAt) {
      for (const [key, entries] of Object.entries(source.learnedAt)) {
        // Convert tuple to record
        if (Array.isArray(entries)) {
          const learned = {};
          for (const [classId, level] of entries) {
            // Skip invalid entries
            if (typeof classId !== "string" || !classId?.length) continue;

            // Split combined entries and transform them to object format
            for (let clsId of classId.split("/")) {
              clsId = clsId.trim().replace(".", "-"); // Sanitize
              if (clsId) learned[clsId] = level;
            }
          }
          source.learnedAt[key] = learned;
        }

        if (foundry.utils.isEmpty(source.learnedAt[key])) delete source.learnedAt[key];
      }
      if (foundry.utils.isEmpty(source.learnedAt)) delete source.learnedAt;
    }

    if (source.spellPoints) {
      if (!source.spellPoints.cost?.length) delete source.spellPoints.cost;
      if (foundry.utils.isEmpty(source.spellPoints)) delete source.spellPoints;
    }

    if (source.clCheck === false) delete source.clCheck;
  }
}
