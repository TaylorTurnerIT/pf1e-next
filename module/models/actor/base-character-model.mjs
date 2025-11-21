import { SpellbookModel } from "./components/spellbook-model.mjs";
import { SkillModel } from "./components/skill-model.mjs";
import { CompactingMixin } from "@models/mixins/compacting-mixin.mjs";

/**
 * Base data model for character-type actors (Character & NPC)
 */
export class BaseCharacterModel extends CompactingMixin(foundry.abstract.TypeDataModel) {
  static defineSchema() {
    const { fields } = foundry.data;

    const optional = { required: false, initial: undefined };

    const number = { nullable: false, integer: true, initial: 0 };
    const nullable = true;
    const integer = true;

    return {
      abilities: new fields.TypedObjectField(
        new fields.SchemaField({
          value: new fields.NumberField({ nullable, required: false, initial: 10 }),
          damage: new fields.NumberField({ integer, nullable, required: false, initial: undefined }),
          drain: new fields.NumberField({ integer, nullable, required: false, initial: undefined }),
          userPenalty: new fields.NumberField({ integer, nullable, required: false, initial: undefined }),
        }),
        {
          required: true,
          initial: () => {
            const abilities = {};
            for (const key of Object.keys(pf1.config.abilities)) {
              abilities[key] = { value: 10 };
            }
            return abilities;
          },
          validateKey: (key) => {
            if (!/^[a-z]+$/.test(key)) {
              throw new Error("Ability score ID may only be basic latin a-z letters");
            }
          },
        }
      ),
      attributes: new fields.SchemaField({
        hpAbility: new fields.StringField({ ...optional, blank: true }),
        cmbAbility: new fields.StringField({ ...optional, blank: true }),
        naturalAC: new fields.NumberField({ ...number, ...optional, nullable, min: 0 }), // @deprecated
        ac: new fields.SchemaField(
          {
            normal: new fields.SchemaField({
              ability: new fields.StringField({ ...optional, blank: true }),
            }),
            touch: new fields.SchemaField({
              ability: new fields.StringField({ ...optional, blank: true }),
            }),
          },
          { ...optional }
        ),
        cmd: new fields.SchemaField(
          {
            strAbility: new fields.StringField({ ...optional, blank: true }),
            dexAbility: new fields.StringField({ ...optional, blank: true }),
          },
          { ...optional }
        ),
        // @deprecated
        sr: new fields.SchemaField(
          {
            formula: new pf1.models.fields.FormulaField(),
          },
          { ...optional }
        ),
        // @deprecated
        saveNotes: new fields.StringField({ ...optional, blank: true }),
        // @deprecated
        acNotes: new fields.StringField({ ...optional, blank: true }),
        // @deprecated
        cmdNotes: new fields.StringField({ ...optional, blank: true }),
        // @deprecated
        srNotes: new fields.StringField({ ...optional, blank: true }),
        attack: new fields.SchemaField(
          {
            meleeAbility: new fields.StringField({ ...optional, blank: true }),
            rangedAbility: new fields.StringField({ ...optional, blank: true }),
          },
          { ...optional }
        ),
        energyDrain: new fields.NumberField({ ...optional, integer, nullable, min: 0 }),
        quadruped: new fields.BooleanField({ ...optional, nullable }),
        savingThrows: new fields.TypedObjectField(
          new fields.SchemaField({
            base: new fields.NumberField({ ...optional, integer }),
            ability: new fields.StringField({ ...optional, blank: true }),
          }),
          {
            initial: () => {
              const saves = {};
              for (const [key, { ability }] of Object.entries(pf1.config.savingThrows)) {
                saves[key] = { ability };
              }
              return saves;
            },
            validateKey: (key) => {
              if (!/^[a-z]+$/.test(key)) {
                throw new Error("Saving throw ID may only be basic latin a-z letters");
              }
            },
          }
        ),
        hp: new fields.SchemaField({
          temp: new fields.NumberField({ ...number, min: 0 }),
          nonlethal: new fields.NumberField({ ...number, min: 0 }),
          offset: new fields.NumberField({ ...number }),
        }),
        wounds: new fields.SchemaField({
          offset: new fields.NumberField({ ...number }),
        }),
        vigor: new fields.SchemaField({
          temp: new fields.NumberField({ ...number, min: 0 }),
          offset: new fields.NumberField({ ...number }),
        }),
        init: new fields.SchemaField(
          {
            value: new fields.NumberField({ ...optional, integer }),
            ability: new fields.StringField({ ...optional, blank: true }),
          },
          { ...optional }
        ),
        speed: new fields.SchemaField({
          land: new fields.SchemaField(
            {
              base: new fields.NumberField({ ...optional, integer, nullable, min: 0, initial: 30 }),
            },
            { ...optional }
          ),
          climb: new fields.SchemaField(
            {
              base: new fields.NumberField({ ...optional, integer, nullable, min: 0 }),
            },
            { ...optional }
          ),
          swim: new fields.SchemaField(
            {
              base: new fields.NumberField({ ...optional, integer, nullable, min: 0 }),
            },
            { ...optional }
          ),
          burrow: new fields.SchemaField(
            {
              base: new fields.NumberField({ ...optional, integer, nullable, min: 0 }),
            },
            { ...optional }
          ),
          fly: new fields.SchemaField(
            {
              base: new fields.NumberField({ ...optional, integer, nullable, min: 0 }),
              maneuverability: new fields.StringField({
                ...optional,
                choices: () => Object.keys(pf1.config.flyManeuverabilities),
              }),
            },
            { ...optional }
          ),
        }),
      }),
      spells: new fields.TypedObjectField(new fields.EmbeddedDataField(SpellbookModel), {
        initial: () => {
          return {
            primary: {},
            secondary: {},
            tertiary: {},
            spelllike: {},
          };
        },
        required: false,
        validateKey: (key) => {
          if (!/^[a-z][a-z0-9]+$/i.test(key)) {
            throw new Error("Spellbook ID can only have alphanumeric symbols.");
          }
        },
      }),
      details: new fields.SchemaField({
        notes: new fields.SchemaField({
          value: new fields.HTMLField({ ...optional }),
        }),
        biography: new fields.SchemaField({
          value: new fields.HTMLField({ ...optional }),
        }),
        xp: new fields.SchemaField({
          value: new fields.NumberField({ integer: true, min: 0, initial: 0 }),
        }),
        height: new fields.StringField({ ...optional }),
        weight: new fields.StringField({ ...optional }),
        gender: new fields.StringField({ ...optional }),
        deity: new fields.StringField({ ...optional }),
        age: new fields.StringField({ ...optional }),
        alignment: new fields.StringField({ ...optional, initial: "tn" }),
        bonusFeatFormula: new pf1.models.fields.FormulaField(),
        bonusSkillRankFormula: new pf1.models.fields.FormulaField(),
        carryCapacity: new fields.SchemaField(
          {
            bonus: new fields.SchemaField(
              {
                user: new fields.NumberField({ ...optional, integer }),
              },
              { ...optional }
            ),
            multiplier: new fields.SchemaField(
              {
                base: new fields.NumberField({ ...optional, integer, min: 1, initial: 1 }),
                user: new fields.NumberField({ ...optional, integer, min: 0, initial: 0 }),
              },
              { ...optional }
            ),
          },
          { ...optional }
        ),
      }),
      skills: new fields.TypedObjectField(new fields.EmbeddedDataField(SkillModel), {
        initial: () => {
          const skills = {};
          for (const key of Object.keys(pf1.config.skills)) {
            skills[key] = {};
          }
          return skills;
        },
        validateKey: (key) => {
          if (!/^[a-z][a-z0-9]+$/i.test(key)) {
            throw new Error("Skill ID can only have alphanumeric symbols.");
          }
        },
      }),
      traits: new fields.SchemaField({
        size: new fields.StringField({
          required: true,
          choices: () => Object.keys(pf1.config.actorSizes),
          initial: "med",
        }),
        ageCategory: new fields.StringField({
          required: true,
          choices: () => Object.keys(pf1.config.ageCategories),
          initial: "adult",
        }),
        aura: new fields.SchemaField(
          {
            custom: new fields.StringField({ ...optional }),
          },
          { ...optional }
        ),
        senses: new fields.SchemaField(
          {
            // Darkvision
            dv: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            // Tremorsense
            ts: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            // Blindsight
            bs: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            // Blindsense
            bse: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            // Low-light vision
            ll: new fields.SchemaField(
              {
                enabled: new fields.BooleanField(),
                multiplier: new fields.SchemaField(
                  {
                    dim: new fields.NumberField({ ...number, min: 2, initial: 2 }),
                    bright: new fields.NumberField({ ...number, min: 2, initial: 2 }),
                  },
                  { ...optional }
                ),
              },
              { ...optional }
            ),
            // Limited vision range
            lv: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, nullable, min: 0, initial: undefined }),
              },
              { ...optional }
            ),
            // Lifesense
            ls: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            // See-in-darkness
            sid: new fields.BooleanField({ ...optional }),
            // Trueseeing
            tr: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            // See invisible
            si: new fields.BooleanField({ ...optional }),
            // Scent
            sc: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            // Thoughtsense
            ths: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional }
            ),
            custom: new fields.StringField({ ...optional }),
          },
          { ...optional }
        ),
        hardness: new fields.NumberField({ ...number, ...optional, nullable, min: 0 }),
        ...pf1.models.fields.factory.resistances(),
        cres: new fields.StringField({ ...optional }),
        regen: new fields.StringField({ ...optional }),
        fastHealing: new fields.StringField({ ...optional }),
        languages: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
        di: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
        dv: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
        ci: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
        weaponProf: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
        armorProf: new fields.SetField(new fields.StringField({ blank: false }), { ...optional }),
        stature: new fields.StringField({ required: true, choices: ["tall", "long"], initial: "tall" }),
      }),
      currency: new fields.TypedObjectField(new fields.NumberField({ integer: true, min: 0 }), {
        validateKey: (key) => {
          if (!/^[a-z][a-z0-9]+$/i.test(key)) {
            throw new Error("Currency ID can only have alphanumeric symbols.");
          }
        },
      }),
      altCurrency: new fields.TypedObjectField(new fields.NumberField({ integer: true, min: 0 }), {
        validateKey: (key) => {
          if (!/^[a-z][a-z0-9]+$/i.test(key)) {
            throw new Error("Currency ID can only have alphanumeric symbols.");
          }
        },
      }),
      config: new fields.SchemaField(
        {
          noManeuvers: new fields.BooleanField({ ...optional }),
        },
        { ...optional }
      ),
    };
  }

  static migrateData(source) {
    // Boolean & Dictionary flags
    if (source.flags) {
      // TODO: Convert bFlags to Set
      if (Array.isArray(source.flags.boolean)) {
        const bFlags = {};
        for (const key of source.flags.boolean) {
          bFlags[pf1.utils.createTag(key, { allowUpperCase: true, allowUnderScore: true })] = true;
        }
        source.flags.boolean = bFlags;
      }
      if (Array.isArray(source.flags)) {
        const dFlags = {};
        for (const [key, value] of source.flags.dictionary) {
          dFlags[pf1.utils.createTag(key, { allowUpperCase: true, allowUnderScore: true })] = value;
        }
        source.flags.dictionary = dFlags;
      }
    }

    // Convert note arrays
    if (source.attributes) {
      const notes = ["acNotes", "cmdNotes", "srNotes"];
      for (const key of notes) {
        const value = source.attributes[key];
        if (Array.isArray(value)) {
          source.attributes[key] = value.join("\n");
        }
      }
    }

    // Speeds
    if (source.attributes?.speed) {
      const arr = ["land", "climb", "swim", "fly", "burrow"];
      for (const key of arr) {
        let value = source.attributes.speed[key];
        if (typeof value === "string") value = parseInt(value);

        if (typeof value === "number") {
          source.attributes.speed[key] = { base: value };
        } else if (value === null) {
          source.attributes.speed[key] = { base: null };
        }
      }
    }

    // Migrate flat health value to offset
    // Relies on .max being recorded with no derived values.
    // Added on 2022-04-26
    if (source.attributes) {
      const keys = ["hp", "wounds", "vigor"];
      for (const key of keys) {
        if (key in source.attributes) {
          const hp = source.attributes[key];
          const value = hp.value;
          if (hp.max > 0) {
            // Fill offset if missing
            hp.offset ??= (value || 0) - hp.max;
          }
        }
      }
    }

    if (source.details) {
      if (source.abilities?.str) {
        // Move carry bonus and multiplier into context
        if (source.details.carryCapacity?.bonus?.user === undefined) {
          const bonus = source.abilities.str.carryBonus;
          if (bonus) {
            foundry.utils.setProperty(source, "details.carryCapacity.bonus.user", bonus);
          }
        }
        if (source.details.carryCapacity?.multiplier?.user === undefined) {
          const mult = source.abilities.str.carryMultiplier;
          if (mult !== undefined) {
            source.details.carryCapacity?.multiplier?.user;
            foundry.utils.setProperty(source, "details.carryCapacity.multiplier.user", (mult || 1) - 1);
          }
        }
      }
    }

    if (source.traits) {
      // Converts sim and mar to simple and martial
      // Added with PF1 v10
      if (source.traits.weaponProf?.length) {
        const wprofs = source.traits.weaponProf;
        const wprofmap = {
          sim: "simple",
          mar: "martial",
        };
        // Fix in-place
        for (const [i, v] of wprofs.entries()) {
          if (v in wprofmap) wprofs[i] = wprofmap[v];
        }
      }
    }

    // Senses
    // Added on (May 12th, 2022 3:31 AM)
    const senses = source.traits?.senses;
    if (senses) {
      if (typeof senses === "string") {
        source.traits.senses = {
          custom: senses,
        };
      }

      // Migrate boolean Scent sense to number
      if (typeof senses.sc === "boolean") {
        senses.sc = { value: senses.sc ? 30 : 0 };
      }

      // Migrate boolean true seeing to number
      if (typeof senses.tr === "boolean") {
        senses.tr = { value: senses.tr ? 120 : 0 };
      }

      for (const id of ["lv", "dv", "ts", "ls", "bs", "bse", "sc", "tr", "ths"]) {
        const sense = senses[id];
        if (typeof sense === "number") {
          senses[id] = { value: sense };
        }
      }
    }

    // DR & ER to complex object
    // Converts { custom:"", value:[{amount,operator,types}] } to [{formula,types}]
    // Since PF1 vNEXT
    if (source.traits) {
      // Transform string format trait
      const transformStringRes = (res) => {
        if (!res) return [];
        if (Array.isArray(res)) return res;

        return res
          .split(pf1.const.re.traitSeparator)
          .filter((t) => t?.trim().length)
          .map((entry) => {
            const re = /(?<value>\d+)/.exec(entry);
            const amount = parseInt(re?.groups.value || "0");
            const type = entry.replace(/\d+\s*\/?/, "").trim();

            return {
              types: [type],
              formula: `${amount}`,
            };
          });
      };

      const transformArrayRes = (res) => {
        if (!res?.length) return [];

        const newRes = [];
        for (const e of res) {
          const { amount, types } = e;
          const isAND = e.operator === false;
          if (isAND && e.types?.length > 1) {
            newRes.push({ formula: `${amount}`, types: [types[0]] }, { formula: `${e.amount}`, types: [types[1]] });
          } else {
            newRes.push({ formula: `${amount}`, types });
          }
        }
        return newRes;
      };

      // Clear empty types
      const cleanTypes = (res) => {
        for (const r of res) {
          if (r.types?.length) {
            r.types = r.types?.filter((t) => !!t);
            if (r.types.length === 0) delete r.types;
          }
        }
        return res;
      };

      const oldDR = source.traits?.dr;
      if (oldDR !== undefined && !Array.isArray(oldDR)) {
        let newDR;
        if (typeof oldDR === "string") {
          newDR = transformStringRes(oldDR);
        } else {
          let customDR = transformStringRes(oldDR.custom);
          customDR = transformArrayRes(customDR).filter((dr) => !dr.types.includes("-") && dr.formula?.length);

          const valueDR = transformArrayRes(oldDR.value);

          newDR = [...valueDR, ...customDR];
        }

        // Common finalization and cleanup
        if (newDR) {
          source.traits.dr = cleanTypes(newDR)
            // Scrap DR with zero amount
            .filter((e) => e.formula);
        }
      }

      const oldER = source.traits?.eres;
      if (oldER !== undefined && !Array.isArray(oldER)) {
        let newER;
        if (typeof oldER === "string") {
          newER = transformStringRes(oldER);
        } else {
          let customER = transformStringRes(oldER.custom);
          customER = transformArrayRes(customER).filter((er) => !er.types.includes("-") && er.formula.length > 0);

          const valueER = transformArrayRes(oldER.value);

          newER = [...valueER, ...customER];
        }

        if (newER) {
          source.traits.eres = cleanTypes(newER)
            // Scrap ER that doesn't do anything or has no types
            .filter((e) => e.formula && e.types[0]);
        }
      }
    }

    // Migrate traits to common format
    // Since PF1 v11
    if (source.traits) {
      const keys = ["di", "dv", "ci", "languages", "armorProf", "weaponProf"];

      for (const key of keys) {
        const trait = source.traits?.[key];
        if (!trait) continue; // Missing

        const selections = pf1.migrations._migrateAnyTrait(trait);
        if (selections) source.traits[key] = selections;
      }
    }

    // Move .attributes.spells.spellbooks to .spells
    // @since PF1 vNEXT
    // BUG: This causes bad state until `==` update is run since server doesn't know any of this.
    if (source.attributes?.spells?.spellbooks) {
      source.spells ??= source.attributes?.spells?.spellbooks;
    }

    return super.migrateData(source);
  }

  /**
   * @internal
   * @override
   * @param {object} changed
   * @param {object} context
   * @param {User} user
   */
  _preUpdate(changed, context, user) {
    const { system } = changed;
    if (!system) return;

    // .value to .offset transformation
    const { attributes } = system;
    if (attributes) {
      for (const key of ["hp", "wounds", "vigor"]) {
        const hp = attributes[key];
        if (hp?.value === undefined) continue;
        if (hp.offset === undefined) {
          const max = hp.max ?? this.attributes[key]?.max ?? 0;
          hp.offset = hp.value - max;
        }
      }

      // Convert excess vigor damage to wounds
      const vigor = attributes.vigor;
      if (vigor?.offset < 0) {
        const maxVigor = this.attributes.vigor.max;
        const excessVigorDamage = -(maxVigor + vigor.offset);
        if (excessVigorDamage > 0) {
          attributes.wounds ??= {};
          attributes.wounds.offset ??= this.attributes?.wounds?.offset ?? 0;
          attributes.wounds.offset -= excessVigorDamage;
          vigor.offset = -maxVigor;
        }
      }
    }

    this._detectHealthChange(changed, context);
  }

  /** @inheritDoc */
  _detectHealthChange(changed, context) {
    if (context.diff === false || context.recursive === false) return; // No delta generation when it's being overwritten

    const deltas = context.pf1?.deltas ?? {};

    const { attributes: attrs } = changed.system;

    if (attrs) {
      const oldAttrs = this.attributes;

      for (const type of ["hp", "wounds", "vigor"]) {
        const hp = attrs[type];
        if (!hp) continue;
        for (const key of ["offset", "temp", "nonlethal"]) {
          if (hp[key] === undefined) continue;
          const diff = hp[key] - (oldAttrs?.[type]?.[key] || 0);
          if (diff && Number.isFinite(diff)) {
            deltas[type] ??= Object.create(null);
            deltas[type][key] = diff;
          }
        }
      }
    }

    const abilities = changed.system.abilities;
    if (abilities) {
      const oldAblData = this.abilities;
      for (const [ablKey, ablData] of Object.entries(abilities)) {
        for (const key of ["damage", "drain", "userPenalty"]) {
          if (ablData[key] === undefined) continue;
          const diff = ablData[key] - (oldAblData?.[ablKey]?.[key] ?? 0);
          if (diff && Number.isFinite(diff)) {
            deltas[ablKey] ??= Object.create(null);
            deltas[ablKey][key] = diff;
          }
        }
      }
    }

    if (changed.system.attributes?.energyDrain !== undefined) {
      const diff = changed.system.attributes?.energyDrain - this.attributes.energyDrain;
      if (diff && Number.isFinite(diff)) {
        deltas.energyDrain = diff;
      }
    }

    if (Object.keys(deltas).length > 0) {
      context.pf1 ??= Object.create(null);
      context.pf1.deltas = deltas;
    }
  }

  /** @override */
  prepareBaseData() {
    this._initializeBaseValues();

    this.attributes.ac.normal.ability ??= "dex";
    this.attributes.ac.touch.ability ??= "dex";
    this.attributes.attack.meleeAbility ??= "str";
    this.attributes.attack.rangedAbility ??= "dex";
    this.attributes.cmbAbility ??= "str";
    this.attributes.cmd.dexAbility ??= "dex";
    this.attributes.cmd.strAbility ??= "str";
    this.attributes.hpAbility ??= "con";
    this.attributes.init.ability ??= "dex";

    this._prepareSkills();
    this._prepareBooks();

    // Deprecations

    this.attributes.spells ??= {};
    Object.defineProperty(this.attributes.spells, "spellbooks", {
      get: () => {
        foundry.utils.logCompatibilityWarning('"attributes.spells.spellbooks" is deprecated in favor of "spells"', {
          since: "PF1 vNEXT",
          until: "PF1 vNEXT+1",
        });
        return this.spells;
      },
    });
  }

  _initializeBaseValues() {
    this.attributes ??= {};
    this.attributes.encumbrance ??= {};
    this.attributes.encumbrance.carriedWeight ??= 0;
    this.attributes.encumbrance.levels ??= {};
    this.attributes.encumbrance.levels.light ??= 0;
    this.attributes.encumbrance.levels.medium ??= 0;
    this.attributes.encumbrance.levels.heavy ??= 0;

    this.attributes.speed ??= {};
    this.attributes.speed.land ??= {};
    this.attributes.speed.land.base ??= 0;
    this.attributes.speed.swim ??= {};
    this.attributes.speed.swim.base ??= 0;
    this.attributes.speed.burrow ??= {};
    this.attributes.speed.burrow.base ??= 0;
    this.attributes.speed.climb ??= {};
    this.attributes.speed.climb.base ??= 0;
    this.attributes.speed.fly ??= {};
    this.attributes.speed.fly.base ??= 0;
    this.attributes.speed.fly.maneuverability ??= "average";

    this.spells ??= {};

    this.attributes.sr ??= {};
    this.attributes.sr.total = 0;

    this.details ??= {};
    this.details.carryCapacity ??= {};
    this.details.carryCapacity.bonus ??= {};
    this.details.carryCapacity.bonus.user ??= 0;
    this.details.carryCapacity.bonus.total = 0;
    this.details.carryCapacity.multiplier ??= {};
    this.details.carryCapacity.multiplier.base ??= 1;
    this.details.carryCapacity.multiplier.user ??= 0;
    this.details.carryCapacity.multiplier.total = 0;

    this.details.feats ??= {};
    this.details.feats.bonus ??= 0;
    this.details.skills ??= {};
    this.details.skills.bonus ??= 0;

    this.attributes.savingThrows ??= {};
    for (const save of Object.values(this.attributes.savingThrows)) {
      save.total = save.base ?? 0;
    }

    this.attributes.hp.max = this.attributes.hp.base ?? 0;
    this.attributes.vigor.max = this.attributes.vigor.base ?? 0;
    this.attributes.wounds.max = this.attributes.wounds.base ?? 0;

    this.attributes.init ??= {};
    this.attributes.init.total = this.attributes.init.value ?? 0;

    this.attributes.ac ??= {};
    this.attributes.ac.normal ??= {};
    this.attributes.ac.touch ??= {};
    this.attributes.ac.flatFooted ??= {};
    this.attributes.cmd ??= {};

    this.attributes.attack ??= {};

    this.traits ??= {};
    this.traits.dr ??= [];
    this.traits.eres ??= [];
    this.traits.ci ??= new Set();
    this.traits.di ??= new Set();
    this.traits.dv ??= new Set();
    this.traits.languages ??= new Set();
    this.traits.armorProf ??= new Set();
    this.traits.weaponProf ??= new Set();

    this.traits.senses ??= {};
    this.traits.senses.bs ??= {};
    this.traits.senses.bse ??= {};
    this.traits.senses.dv ??= {};
    this.traits.senses.llv ??= {};
    this.traits.senses.llv.enabled ??= false;
    this.traits.senses.llv.multiplier ??= {};
    this.traits.senses.llv.multiplier.dim ??= 2;
    this.traits.senses.llv.multiplier.bright ??= 2;
    this.traits.senses.ls ??= {};
    this.traits.senses.lv ??= {};
    this.traits.senses.lv.value ??= null;
    this.traits.senses.sc ??= {};
    this.traits.senses.ths ??= {};
    this.traits.senses.tr ??= {};
    this.traits.senses.ts ??= {};
    this.traits.senses.si ??= false;
    this.traits.senses.sid ??= false;
    this.traits.aura ??= {};

    for (const abl of Object.values(this.abilities)) {
      abl.checkMode = 0;
      abl.total = 0;
      abl.undrained = 0;
    }
  }

  /**
   * Prepare Skills
   */
  _prepareSkills() {
    for (const [sklId, skl] of Object.entries(this.skills)) {
      skl.custom = !(sklId in pf1.config.skills);
      skl.hasSubskills = pf1.config.skills[sklId]?.subskills === true;
    }

    // Soft add possibly missing configurations
    for (const [key, config] of Object.entries(pf1.config.skills)) {
      // But only if they haven't been deleted
      if (key in this.skills) {
        const skl = this.skills[key];
        skl.ability ??= config.ability;
        skl.rt ??= config.rt;
        if (config.subskills) skl.subskills = {};
      }
    }
  }

  /**
   * Prepare spellbook data
   *
   * @internal
   */
  _prepareBooks() {
    const books = this.spells;
    if (!books) return;

    for (const [key, book] of Object.entries(books)) {
      book.id = key;
      book.prepareDependentData();
    }
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();

    this._finalizeBooks();
  }

  /**
   * Finalize data in spellbooks
   *
   * @internal
   */

  _finalizeBooks() {
    const books = this.spells;
    if (!books) return;

    for (const book of Object.values(books)) {
      book.finalizeData();
    }
  }

  /** @inheritDoc */
  static pruneData(source) {
    if (source.abilities) {
      for (const abl of Object.values(source.abilities)) {
        if (!(abl.damage > 0)) delete abl.damage;
        if (!(abl.drain > 0)) delete abl.drain;
        if (!(abl.userPenalty > 0)) delete abl.userPenalty;
      }
    }

    if (source.attributes) {
      if (source.attributes.speed) {
        for (const speed of Object.values(source.attributes.speed)) {
          if (speed === undefined) continue;
          if (!(speed.value > 0)) delete speed.value;
        }

        if (source.attributes.speed.fly) {
          if (!(source.attributes.speed.fly.value > 0)) {
            if (source.attributes.speed.fly.maneuverability == "average") {
              delete source.attributes.speed.fly.maneuverability;
            }
          }
        }
      }

      if (source.spells) {
        for (const [bookId, book] of Object.entries(source.spells)) {
          pf1.models.actor.components.SpellbookModel.pruneData(book);
        }
      }

      if (source.attributes.energyDrain === 0) delete source.attributes.energyDrain;
      if (source.attributes.naturalAC === null) delete source.attributes.naturalAC;
      if (source.attributes.quadruped === null) delete source.attributes.quadruped;
    }

    if (source.details) {
      if (source.details.bonusFeatFormula?.length === 0) delete source.details.bonusFeatFormula;
      if (source.details.bonusSkillRankFormula?.length === 0) delete source.details.bonusSkillRankFormula;

      if (source.details.carryCapacity) {
        if (source.details.carryCapacity.bonus?.user === 0) delete source.details.carryCapacity.bonus.user;
        if (foundry.utils.isEmpty(source.details.carryCapacity.bonus)) delete source.details.carryCapacity.bonus;

        if (source.details.carryCapacity.multiplier?.base === 1) delete source.details.carryCapacity.multiplier.base;
        if (source.details.carryCapacity.multiplier?.user === 0) delete source.details.carryCapacity.multiplier.user;
        if (foundry.utils.isEmpty(source.details.carryCapacity.multiplier))
          delete source.details.carryCapacity.multiplier;

        if (foundry.utils.isEmpty(source.details.carryCapacity)) delete source.details.carryCapacity;
      }
    }

    if (source.config) {
      if (source.config.noManeuvers === false) delete source.config.noManeuvers;
      if (foundry.utils.isEmpty(source.config)) delete source.config;
    }
  }

  /**
   * Checks if there's any matching proficiency
   *
   * @abstract
   * @param {pf1.document.item.ItemEquipmentPF} item - The item to check for.
   * @returns {boolean} Whether the actor is proficient with that item.
   */
  hasArmorProficiency(item) {
    return true;
  }

  /**
   * Test if actor is proficient with specified weapon.
   *
   * @abstract
   * @param {ItemPF} item - Item to test
   * @param {object} [options] - Additional options
   * @param {boolean} [options.override=true] - Allow item's proficiency override to influence the result.
   * @returns {boolean} - Proficiency state
   */
  hasWeaponProficiency(item, { override = true } = {}) {
    return true;
  }
}
