import * as PF1CONST from "../../../const.mjs";
import { BaseActorModel } from "./base-actor-model.mjs";
import { RollPF } from "@dice/roll.mjs";
import { reduceLegacyChanges } from "@root/engine/legacy-change-reducer.ts";

/* Modified by PF1e-Next (2026-12-07, 2026-12-25): fixed RE-005 reach clobbering, RE-006 AC-penalty CMD omission,
 * RE-014 Reflex refAbl check, RE-015 loseDexToAC CMD clamping/dodge/haste stripping, RE-025 multi-armor AC mixing,
 * Wave 2B userPenalty sign, exact fractional saves/BAB, CRB Table 7-4 carrying capacity & overloaded load,
 * Undead/Construct Con — & bonus HP auto-wiring, min 1 HP/HD, drain floor, negative-level Init, and wound thresholds. */

const STANDARD_FRACTIONAL_CLASS_TYPES = new Set(["base", "prestige", "npc", "racial"]);

/**
 * Normalize a Foundry Change / MetaChange or lightweight mock into a plain entry for `reduceLegacyChanges`.
 *
 * @param {object} ch - Change instance or mock
 * @returns {object}
 */
function toLegacyReducerEntry(ch) {
  return {
    id: ch.id,
    _id: ch._id,
    uniqueId: ch.uniqueId,
    target: ch.target,
    type: ch.type,
    operator: ch.operator,
    value: ch.value,
    isActive: ch.isActive ?? true,
    document: ch.document,
    parent: ch.parent,
    constraints: ch.constraints,
    abilitySource: ch.abilitySource,
    abilityDerivation: ch.abilityDerivation,
  };
}

/**
 * Compute exact integer-rational fractional base save total (in sixths, Pathfinder Unchained p. 96)
 * so floating-point sums like `1/3 + 4/3 + 1/3` yield exact `2` rather than `1.9999999999999998 -> 1`.
 *
 * @param {Iterable<object>} classes - Class items on the actor
 * @param {string} saveId - Saving throw key (`"fort" | "ref" | "will"`)
 * @returns {{ baseTotal: number, hasGoodSave: boolean }}
 */
export function computeExactFractionalSaveTotal(classes, saveId) {
  let sixths = 0;
  let extraFloat = 0;
  let hasGoodSave = false;

  for (const cls of classes) {
    const sys = cls?.system ?? {};
    const saveEntry = sys.savingThrows?.[saveId];
    if (!saveEntry) continue;

    const hasExplicitHd = sys.hitDice !== undefined || sys.level !== undefined;
    const rawHd = sys.hitDice ?? sys.level ?? 0;
    const hitDice = hasExplicitHd
      ? (Number.isFinite(Number(rawHd)) ? Math.max(0, Math.trunc(Number(rawHd))) : 0)
      : null;

    const saveType = saveEntry.value;
    if (hitDice !== null && hitDice <= 0) {
      if (saveType !== "custom") continue;
    }

    const classType = cls.subType || sys.subType || "base";
    const isStandardProgression = hitDice !== null
      && hitDice > 0
      && (saveType === "high" || saveType === "low")
      && STANDARD_FRACTIONAL_CLASS_TYPES.has(classType);

    if (isStandardProgression) {
      sixths += (saveType === "high" ? 3 : 2) * hitDice;
      const goodAllowed = globalThis.pf1?.config?.classFractionalSavingThrowFormulas?.[classType]?.goodSave ?? true;
      if (saveEntry.good === true || (saveEntry.good === undefined && saveType === "high" && goodAllowed === true)) {
        hasGoodSave = true;
      }
    }
    else {
      const clsBase = Number(saveEntry.base ?? 0);
      if (Number.isFinite(clsBase) && clsBase !== 0) {
        const asSixths = Math.round(clsBase * 6);
        if (Math.abs(clsBase * 6 - asSixths) < 1e-6) {
          sixths += asSixths;
        }
        else {
          extraFloat += clsBase;
        }
      }
      if (saveEntry.good === true && (hitDice === null || hitDice > 0)) {
        hasGoodSave = true;
      }
    }
  }

  const baseTotal = extraFloat === 0
    ? Math.floor(sixths / 6)
    : Math.floor((sixths / 6) + extraFloat);

  return { baseTotal, hasGoodSave };
}

/**
 * Compute exact BAB total (integer quarters in fractional mode, Pathfinder Unchained p. 96).
 *
 * @param {Iterable<object>} classes - Class items on the actor
 * @param {boolean} useFractional - Whether fractional base bonuses are enabled
 * @returns {number}
 */
export function computeExactFractionalBabTotal(classes, useFractional) {
  let quarters = 0;
  let extraFloat = 0;
  let standardSum = 0;

  for (const cls of classes) {
    const sys = cls?.system ?? {};
    const hasExplicitHd = sys.hitDice !== undefined || sys.level !== undefined;
    const rawHd = sys.hitDice ?? sys.level ?? 0;
    const hitDice = hasExplicitHd
      ? (Number.isFinite(Number(rawHd)) ? Math.max(0, Math.trunc(Number(rawHd))) : 0)
      : null;

    if (hitDice !== null && hitDice <= 0 && sys.bab !== "custom") continue;

    if (useFractional) {
      const babRate = sys.bab;
      if (hitDice !== null && hitDice > 0 && (babRate === "high" || babRate === "med" || babRate === "low")) {
        let rateNum = 2;
        if (babRate === "high") rateNum = 4;
        else if (babRate === "med") rateNum = 3;
        quarters += rateNum * hitDice;
      }
      else {
        const clsBab = Number(sys.babBase ?? 0);
        if (Number.isFinite(clsBab) && clsBab !== 0) {
          const asQuarters = Math.round(clsBab * 4);
          if (Math.abs(clsBab * 4 - asQuarters) < 1e-6) {
            quarters += asQuarters;
          }
          else {
            extraFloat += clsBab;
          }
        }
      }
    }
    else {
      const clsBab = Number(sys.babBase ?? 0);
      if (Number.isFinite(clsBab)) {
        standardSum += clsBab;
      }
    }
  }

  if (!useFractional) return Math.floor(standardSum);
  return extraFloat === 0
    ? Math.floor(quarters / 4)
    : Math.floor((quarters / 4) + extraFloat);
}

/**
 * Compute exact CRB Table 7-4 heavy carrying capacity in pounds (CRB p. 171, "Tremendous Strength").
 * Clamps non-finite, null, or `<= 0` Strength scores to `0`, and uses discrete decade `4^n`
 * scaling from Table 7-4 rows 20–29 for `Str >= 30`.
 *
 * @param {number | null | undefined} rawCarryStr - Effective carrying Strength score
 * @param {number} carryMultiplier - Size/quadruped/item carrying multiplier
 * @param {readonly number[]} table - CRB Table 7-4 heavy load lookup (`0..30`)
 * @returns {number}
 */
export function computeCarryHeavyLoad(rawCarryStr, carryMultiplier, table) {
  const carryStr = typeof rawCarryStr === "number" && Number.isFinite(rawCarryStr) && rawCarryStr > 0
    ? Math.floor(rawCarryStr)
    : 0;
  const safeMult = typeof carryMultiplier === "number" && Number.isFinite(carryMultiplier) && carryMultiplier > 0
    ? carryMultiplier
    : 0;

  let baseHeavy;
  if (carryStr >= 30) {
    const baseIndex = 20 + (carryStr % 10);
    const decades = Math.floor((carryStr - 20) / 10);
    baseHeavy = (table[baseIndex] ?? 0) * (4 ** decades);
  }
  else {
    baseHeavy = table[carryStr] ?? 0;
  }

  return Math.floor(baseHeavy * safeMult);
}

/**
 * Base data model for character-type actors (Character & NPC)
 *
 * @abstract
 * @hideconstructor
 */
export class BaseCharacterModel extends BaseActorModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const { fields } = foundry.data;

    const optional = { required: false, initial: undefined };

    const number = { nullable: false, integer: true, initial: 0 };
    const nullable = true;
    const integer = true;

    return {
      ...super.defineSchema(),
      abilities: new fields.TypedObjectField(
        new fields.SchemaField({
          value: new fields.NumberField({ integer, nullable, required: false, min: 0, initial: 10 }),
          damage: new fields.NumberField({ integer, nullable, ...optional, min: 0 }),
          drain: new fields.NumberField({ integer, nullable, ...optional, min: 0 }),
          userPenalty: new fields.NumberField({ integer, nullable, ...optional, min: 0 }),
          total: new fields.NumberField({ integer, persisted: false, initial: 0 }),
          undrained: new fields.NumberField({ integer, persisted: false, initial: 0 }),
          penalty: new fields.NumberField({ integer, persisted: false, initial: 0 }),
          checkMod: new fields.NumberField({ integer, persisted: false, initial: 0 }),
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
        },
      ),
      attributes: new fields.SchemaField({
        hpAbility: new fields.StringField({ ...optional, blank: true }),
        cmbAbility: new fields.StringField({ ...optional, blank: true }),
        ac: new fields.SchemaField(
          {
            normal: new fields.SchemaField({
              ability: new fields.StringField({ ...optional, blank: true }),
            }),
            touch: new fields.SchemaField({
              ability: new fields.StringField({ ...optional, blank: true }),
            }),
          },
          { ...optional },
        ),
        cmd: new fields.SchemaField(
          {
            strAbility: new fields.StringField({ ...optional, blank: true }),
            dexAbility: new fields.StringField({ ...optional, blank: true }),
          },
          { ...optional },
        ),
        sr: new fields.SchemaField({
          total: new fields.NumberField({ min: 0, integer: true }),
        }, { persisted: false }),
        attack: new fields.SchemaField(
          {
            meleeAbility: new fields.StringField({ ...optional, blank: true }),
            rangedAbility: new fields.StringField({ ...optional, blank: true }),
          },
          { ...optional },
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
          },
        ),
        hp: new fields.SchemaField({
          temp: new fields.NumberField({ ...number, min: 0 }),
          nonlethal: new fields.NumberField({ ...number, min: 0 }),
          offset: new fields.NumberField({ ...number }),
          max: new fields.NumberField({ integer: true, persisted: false, initial: 0 }),
          value: new fields.NumberField({ integer: true, required: false, initial: undefined }), // HACK: See Issue#4979
        }),
        wounds: new fields.SchemaField({
          offset: new fields.NumberField({ ...number }),
          max: new fields.NumberField({ integer: true, persisted: false, initial: 0 }),
          value: new fields.NumberField({ integer: true, required: false, initial: undefined }), // HACK: See Issue#4979
        }),
        vigor: new fields.SchemaField({
          temp: new fields.NumberField({ ...number, min: 0 }),
          offset: new fields.NumberField({ ...number }),
          max: new fields.NumberField({ integer: true, persisted: false, initial: 0 }),
          value: new fields.NumberField({ integer: true, required: false, initial: undefined }), // HACK: See Issue#4979
        }),
        init: new fields.SchemaField(
          {
            value: new fields.NumberField({ ...optional, integer }),
            ability: new fields.StringField({ ...optional, blank: true }),
          },
          { ...optional },
        ),
      }),
      spells: new fields.ObjectField({ persisted: false }),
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
          { ...optional },
        ),
        senses: new fields.SchemaField(
          {
            // Darkvision
            dv: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
            ),
            // Tremorsense
            ts: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
            ),
            // Blindsight
            bs: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
            ),
            // Blindsense
            bse: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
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
                  { ...optional },
                ),
              },
              { ...optional },
            ),
            // Limited vision range
            lv: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, nullable, min: 0, initial: undefined }),
              },
              { ...optional },
            ),
            // Lifesense
            ls: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
            ),
            // See-in-darkness
            sid: new fields.BooleanField({ ...optional }),
            // Trueseeing
            tr: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
            ),
            // See invisible
            si: new fields.BooleanField({ ...optional }),
            // Scent
            sc: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
            ),
            // Thoughtsense
            ths: new fields.SchemaField(
              {
                value: new fields.NumberField({ ...number, ...optional, min: 0, nullable }),
              },
              { ...optional },
            ),
            custom: new fields.StringField({ ...optional }),
          },
          { ...optional },
        ),
        hardness: new fields.NumberField({ ...number, ...optional, nullable, min: 0 }),
        ...pf1.models.fields.factory.resistances(),
        cres: new fields.StringField({ ...optional }),
        regen: new fields.StringField({ ...optional }),
        fastHealing: new fields.StringField({ ...optional }),
        languages: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        di: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        dv: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        ci: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        weaponProf: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
        armorProf: new fields.SetField(new fields.StringField({ blank: false, required: true }), { ...optional }),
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
      movement: new fields.SchemaField({
        land: new fields.SchemaField({
          total: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          base: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          unhindered: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
        }),
        climb: new fields.SchemaField({
          total: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          base: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          unhindered: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
        }),
        swim: new fields.SchemaField({
          total: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          base: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          unhindered: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
        }),
        burrow: new fields.SchemaField({
          total: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          base: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          unhindered: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
        }),
        fly: new fields.SchemaField({
          total: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          base: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          unhindered: new fields.NumberField({ integer: 0, min: 0, initial: 0 }),
          maneuverability: new fields.NumberField({ integer: 0, initial: 0 }),
        }),
      }, { persisted: false }),
      carryCapacity: new fields.SchemaField(
        {
          bonus: new fields.SchemaField({
            total: new fields.NumberField({ integer: true, min: 0 }),
          }),
          multiplier: new fields.SchemaField({
            total: new fields.NumberField({ integer, persisted: false, min: 0, initial: 0 }),
          }),
        },
        { persisted: false },
      ),
      config: new fields.SchemaField(
        {
          noManeuvers: new fields.BooleanField({ ...optional }),
        },
        { ...optional },
      ),
    };
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  static migrateData(source, ...args) {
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
    // Since PF1 v12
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
              formula: String(amount),
            };
          });
      };

      const transformArrayRes = (res) => {
        if (!res?.length) return [];

        const newRes = [];
        for (const e of res) {
          let { amount, formula, types } = e;
          formula ||= String(amount);

          const isAND = e.operator === false || e.operator === "and" || e.logic === "and";

          if (isAND && e.types?.length > 1) {
            newRes.push({ formula, types, operator: "and" });
          }
          else {
            newRes.push({ formula, types });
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
        }
        else {
          let customDR = transformStringRes(oldDR.custom);
          customDR = transformArrayRes(customDR).filter((dr) => !dr.types.includes("-") && dr.formula?.length);

          const valueDR = transformArrayRes(oldDR.value);

          newDR = [...valueDR, ...customDR];
        }

        // Common finalization and clean-up
        if (newDR) {
          source.traits.dr = cleanTypes(newDR)
            // Scrap DR with zero amount
            .filter((e) => e.formula);
        }
      }
      else if (Array.isArray(oldDR)) {
        for (const e of oldDR) {
          if (!e || typeof e !== "object") continue;
          if (e.operator === false || e.logic === "and") e.operator = "and";
          else if (e.operator === true || e.logic === "or") e.operator = "or";
        }
      }

      const oldER = source.traits?.eres;
      if (oldER !== undefined && !Array.isArray(oldER)) {
        let newER;
        if (typeof oldER === "string") {
          newER = transformStringRes(oldER);
        }
        else {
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

        const selections = pf1.migrations.model._migrateAnyTrait(trait);
        if (selections) source.traits[key] = selections;

        // Prevent undefined and empty strings as values from olrder data
        source.traits[key] = source.traits[key].filter((e) => e?.length > 0);
      }
    }

    // Move .attributes.spells.spellbooks to items
    // @since PF1 v12
    if (source.attributes?.spells?.spellbooks) {
      foundry.utils.setProperty(source, "_pending.spells", source.attributes?.spells?.spellbooks);
    }

    // Move .skills to items
    // @since PF1 v12
    if (source.skills) {
      foundry.utils.setProperty(source, "_pending.skills", source.skills);
    }

    // Move .attributes.speed to items
    // @since PF1 v12
    const attribs = foundry.data.operators.DataFieldOperator.get(source.attributes);
    const speed = foundry.data.operators.DataFieldOperator.get(attribs?.speed);
    if (speed) foundry.utils.setProperty(source, "_pending.movement", speed);

    const details = foundry.data.operators.DataFieldOperator.get(source.details);
    if (details) {
      details.carryCapacity ??= {};
      const capacity = foundry.data.operators.DataFieldOperator.get(details.carryCapacity);

      if (source.abilities?.str) {
        // Move carry bonus and multiplier into context
        if (capacity?.bonus?.user === undefined) {
          const bonus = source.abilities.str.carryBonus;
          if (bonus) {
            foundry.utils.setProperty(capacity, "bonus.user", bonus);
          }
        }
        if (capacity?.multiplier?.user === undefined) {
          const mult = source.abilities.str.carryMultiplier;
          if (mult !== undefined) {
            foundry.utils.setProperty(capacity, "multiplier.user", (mult || 1) - 1);
          }
        }
      }

      const extraneousFields = {};
      if (details.bonusFeatFormula?.length) extraneousFields.bonusFeats = details.bonusFeatFormula;
      if (details.bonusSkillRankFormula?.length) extraneousFields.bonusSkills = details.bonusSkillRankFormula;
      if (capacity?.bonus?.user !== undefined) extraneousFields.carryBonus = capacity?.bonus?.user;
      if (capacity?.multiplier?.user !== undefined) extraneousFields.carryMultiplier = capacity?.multiplier?.user;

      if (!foundry.utils.isEmpty(extraneousFields))
        foundry.utils.setProperty(source, "_pending.extranousDetails", extraneousFields);
    }

    if (attribs) {
      const extraneousFields = {};
      if (attribs.naturalAC) extraneousFields.nac = attribs.naturalAC;
      if (attribs.sr?.formula) extraneousFields.sr = attribs.sr.formula;
      if (attribs.acNotes) extraneousFields.acNotes = attribs.acNotes;
      if (attribs.saveNotes) extraneousFields.saveNotes = attribs.saveNotes;
      if (attribs.cmdNotes) extraneousFields.cmdNotes = attribs.cmdNotes;
      if (attribs.srNotes) extraneousFields.srNotes = attribs.srNotes;

      if (!foundry.utils.isEmpty(extraneousFields))
        foundry.utils.setProperty(source, "_pending.extranousAttributes", extraneousFields);
    }

    return super.migrateData(source, ...args);
  }

  /**
   * @override
   * @hidden
   * @param {object} changed
   * @param {object} context
   * @param {User} user
   */
  async _preCreate(data, context, user) {
    const isFragile = !foundry.utils.isEmpty(this._pending);
    if (isFragile) return;

    const noSkills = this.parent.itemTypes.skill.length === 0;
    if (noSkills) {
      const skills = await pf1.utils.internal.getSkillSet();

      const importOptions = { clearOwnership: true, clearSort: true, clearFolder: true };
      const skillData = skills.map(
        (skl) => skl.inCompendium
          ? game.items.fromCompendium(skl, importOptions)
          : skl.clone({}, { addSource: true }).toObject(),
      );

      this.parent.updateSource({ items: skillData });
    }
  }

  /**
   * @override
   * @hidden
   * @param {object} changed
   * @param {object} context
   * @param {User} user
   */
  async _preUpdate(changed, context, user) {
    const result = await super._preUpdate(changed, context, user);
    if (result === false) return false;

    const { system } = changed;
    if (!system) return;

    if (context.diff === false || context.recursive === false) return; // Don't diff if we were told not to diff
    if (context.pf1?.action === "migration") return;

    // These mitigate corrupt _pending update data generation
    // @deprecated - Deny old spell location updates
    if (system.attributes?.spells) {
      console.warn("PF1 | system.attributes.spells update denied; target data does not exist");
      delete system.attributes.spells;
    }
    // @deprecated - Deny old skill location updates
    if (system.skills) {
      console.warn("PF1 | system.skills update denied; target data does not exist");
      delete system.skills;
    }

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
        hp.value = _del; // HACK: Never allow .value to pass through; See Issue#4979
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

    if (changed.system.attributes?.quadruped !== undefined) {
      const quad = changed.system.attributes.quadruped;
      const quadRace = this.race?.system.quadruped ?? false;
      // Null if setting quadruped to same as race (no override)
      if (quad === quadRace) changed.system.attributes.quadruped = null;
    }

    const xp = changed.system?.details?.xp;
    if (xp && "value" in xp) {
      context.pf1 ??= {};
      context.pf1.original ??= {};
      context.pf1.original.xp = this.details.xp.value;
    }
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
      context.pf1 ??= {};
      context.pf1.deltas = deltas;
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
      if (source.attributes.energyDrain === 0) delete source.attributes.energyDrain;
      if (source.attributes.quadruped === null) delete source.attributes.quadruped;
    }

    if (source.traits) {
      // Clear unused senses
      if (source.traits.senses) {
        if (source.traits.senses.ll?.enabled === false) {
          delete source.traits.senses.ll;
        }
        if (source.traits.senses.sid === false) delete source.traits.senses.sid;
        if (source.traits.senses.si === false) delete source.traits.senses.si;
        if (source.traits.senses.sc?.value <= 0) delete source.traits.senses.sc;
        if (source.traits.senses.ths?.value <= 0) delete source.traits.senses.ths;
        if (source.traits.senses.tr?.value <= 0) delete source.traits.senses.tr;
        if (source.traits.senses.ls?.value <= 0) delete source.traits.senses.ls;
        if (source.traits.senses.lv?.value === null) delete source.traits.senses.lv;
        if (source.traits.senses.bs?.value <= 0) delete source.traits.senses.bs;
        if (source.traits.senses.bse?.value <= 0) delete source.traits.senses.bse;
        if (source.traits.senses.ts?.value <= 0) delete source.traits.senses.ts;
        if (source.traits.senses.dv?.value <= 0) delete source.traits.senses.dv;
        if (!source.traits.senses.custom) delete source.traits.senses.custom;
      }
    }

    if (source.config) {
      if (source.config.noManeuvers === false) delete source.config.noManeuvers;
      if (foundry.utils.isEmpty(source.config)) delete source.config;
    }
  }

  // DATA PREPARATION

  /**
   * @override
   * @hidden
   */
  prepareBaseData() {
    super.prepareBaseData();

    this._initializeBaseValues();
    this._addReactiveValues();

    this.attributes.ac.normal.ability ??= "dex";
    this.attributes.ac.touch.ability ??= "dex";
    this.attributes.attack.meleeAbility ??= "str";
    this.attributes.attack.rangedAbility ??= "dex";
    this.attributes.cmbAbility ??= "str";
    this.attributes.cmd.dexAbility ??= "dex";
    this.attributes.cmd.strAbility ??= "str";
    this.attributes.hpAbility ??= "con";
    this.attributes.init.ability ??= "dex";

    // Size
    const baseSize = this.traits.size || "med";
    this.traits.size = {
      base: baseSize,
      value: pf1.utils.Size.getIndex(baseSize),
    };

    // Age category
    const baseAge = this.traits.ageCategory || "adult";
    const ageValue = Object.keys(pf1.config.ageCategories).indexOf(baseAge);
    this.traits.ageCategory = {
      base: baseAge,
      value: ageValue,
      physical: ageValue,
      mental: ageValue,
    };

    this._prepareTraits();
    this._prepareSenses();

    this._prepareSpellcasting();

    this.asf = {
      base: 0,
    };

    // Deprecations

    this.attributes.spells ??= {};
    Object.defineProperty(this.attributes.spells, "spellbooks", {
      get: () => {
        foundry.utils.logCompatibilityWarning('"attributes.spells.spellbooks" is deprecated in favor of "spells"', {
          since: "PF1 v12",
          until: "PF1 v13",
          once: true,
        });
        return this.spells;
      },
    });

    Object.defineProperty(this.attributes, "speed", {
      get: () => {
        foundry.utils.logCompatibilityWarning('"system.attributes.speed" is deprecated in favor of "system.movement"', {
          since: "PF1 v12",
          until: "PF1 v13",
          once: true,
        });

        return this.movement;
      },
      enumerable: false,
      configurable: false,
    });

    Object.defineProperty(this.details, "carryCapacity", {
      get: () => {
        foundry.utils.logCompatibilityWarning('"details.carryCapacity" is deprecated in favor of "carryCapacity"', {
          since: "PF1 v12",
          until: "PF1 v13",
        });
        return this.carryCapacity;
      },
    });
  }

  /** @inheritDoc */
  _prepareDependentData() {
    super._prepareDependentData();

    for (const spell of this.parent.itemTypes.spellcasting) {
      this.spells[spell.system.identifier] = spell.system;
    }

    // Update total level and mythic tier
    // TODO: Convert into change targets
    const classes = this.parent.itemTypes.class;

    let hd = 0,
      mythic = 0,
      level = 0;
    for (const cls of classes) {
      hd += cls.system.hitDice || 0;
      if (!pf1.config.xpUnboundClasses.has(cls.subType)) {
        level += cls.system.level || 0;
      }
      mythic += cls.system.mythicTier || 0;
    }

    this.attributes.hd.total = hd;
    this.details.level.value = level;
    this.details.mythicTier = mythic;

    // Reset BAB (exact integer quarters under fractional rules, Pathfinder Unchained p. 96)
    this.attributes.bab.total = computeExactFractionalBabTotal(classes, Boolean(pf1.settings?.fractional));

    this._setClassSkills();
    this._prepareSkills();
  }

  /**
   * @internal
   */
  _prepareSkills() {
    const skills = this.parent.itemTypes.skill;
    const subskills = [];

    this.skills = {};

    for (const skl of skills) {
      const { grouping, identifier } = skl.system;
      if (grouping) {
        subskills.push(skl);
        continue;
      }

      if (identifier) {
        if (identifier in this.skills) {
          console.warn(`PF1 | Skill "${skl.system.fullName}" has identical identifier with "${this.skills[identifier].fullName}"\nUUID:`, skl.uuid);
        }
        else {
          this.skills[identifier] = skl.system;
        }
      }
      else {
        console.warn(`PF1 | Skill "${skl.name}" lacks an identifier\nUUID:`, skl.uuid);
      }
    }

    for (const skl of subskills) {
      const { grouping, identifier } = skl.system;
      const parent = this.skills[grouping];
      if (!identifier) {
        console.warn(`PF1 | Skill "${skl.name}" lacks an identifier\nUUID:`, skl.uuid);
      }
      else if (parent && parent.subskills) {
        if (identifier in parent.subSkills) {
          console.warn(`PF1 | Skill "${skl.system.fullName}" has identical identifier with "${parent.subSkills[identifier].fullName}"\nUUID:`, skl.uuid);
        }
        else {
          parent.subSkills[identifier] = skl.system;
        }
      }
      else {
        console.warn(`PF1 | Skill "${skl.system.fullIdentifier}" has invalid or missing parent.\nUUID:`, skl.uuid);
      }
    }
  }

  /**
   * Collect class skill info
   *
   * @protected
   */
  _setClassSkills() {
    /** @type {Set<string>} */
    const classSkills = new Set();

    for (const csItem of this.parent.items) {
      if (!csItem.system.classSkills?.size) continue;

      for (const cs of csItem.system.classSkills) {
        classSkills.add(cs);
      }
    }

    this.classSkills = classSkills;
  }

  /**
   * Add getters for values that are fine calculating themselves
   */
  _addReactiveValues() {
    // Offset relative health
    for (const key of ["hp", "wounds", "vigor"]) {
      const hp = this.attributes[key];
      Object.defineProperty(hp, "value", {
        get() {
          return this.max + this.offset;
        },
      });
    }
  }

  _initializeBaseValues() {
    this.attributes ??= {};
    this.attributes.hd = { total: 0 };

    this.attributes.encumbrance = {
      carriedWeight: 0,
      levels: {
        light: 0,
        medium: 0,
        heavy: 0,
      },
      get maxDexBonus() {
        return this.maxDex;
      },
    };

    this.attributes.energyDrain ??= 0;

    this.attributes.sr.total = 0;

    this.details ??= {};
    this.details.level = { value: 1 };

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
    this.attributes.init.total = 0;

    this.attributes.ac ??= {};
    this.attributes.ac.normal ??= {};
    this.attributes.ac.normal.total = 10;
    this.attributes.ac.touch ??= {};
    this.attributes.ac.touch.total = 10;
    this.attributes.ac.flatFooted ??= {};
    this.attributes.ac.flatFooted.total = 10;
    this.attributes.cmd ??= {};
    this.attributes.cmd.total = 10;
    this.attributes.cmd.flatFootedTotal = 10;

    this.attributes.acp = {
      armorBonus: 0,
      shieldBonus: 0,
      gear: 0,
      encumbrance: 0,
      total: 0,
      skill: 0,
      attackPenalty: 0,
    };

    this.attributes.attack ??= {};
    this.attributes.attack.general = 0;
    this.attributes.attack.melee = 0;
    this.attributes.attack.natural = 0;
    this.attributes.attack.ranged = 0;
    this.attributes.attack.thrown = 0;
    this.attributes.attack.shared = 0;
    this.attributes.attack.critConfirm = 0;

    this.traits ??= {};
    this.traits.dr ??= [];
    this.traits.eres ??= [];
    this.traits.ci ??= new Set();
    this.traits.di ??= new Set();
    this.traits.dv ??= new Set();
    this.traits.languages ??= new Set();
    this.traits.armorProf ??= new Set();
    this.traits.weaponProf ??= new Set();

    this.traits.cres ??= "";
    this.traits.regen ??= "";

    this.traits.senses ??= {};
    this.traits.senses.bs ??= {};
    this.traits.senses.bse ??= {};
    this.traits.senses.dv ??= {};
    this.traits.senses.ll ??= {};
    this.traits.senses.ll.enabled ??= false;
    this.traits.senses.ll.multiplier ??= {};
    this.traits.senses.ll.multiplier.dim ??= 2;
    this.traits.senses.ll.multiplier.bright ??= 2;
    this.traits.senses.ls ??= {};
    this.traits.senses.lv ??= {};
    this.traits.senses.lv.value ??= null;
    this.traits.senses.sc ??= {};
    this.traits.senses.ths ??= {};
    this.traits.senses.tr ??= {};
    this.traits.senses.ts ??= {};
    this.traits.senses.si ??= false;
    this.traits.senses.sid ??= false;

    this.traits.reach ??= {};

    this.traits.aura ??= {};

    for (const abl of Object.values(this.abilities)) {
      abl.damage ??= 0;
      abl.drain ??= 0;
      abl.userPenalty ??= 0;
      abl.base = abl.value;
    }

    this.attributes.bab ??= {};
    this.attributes.bab.total = 0;

    this.attributes.maxDexBonus = null;

    this.ac = {
      normal: {
        total: 0,
        base: 0,
        enh: 0,
        misc: 0,
      },
      natural: {
        total: 0,
        base: 0,
        misc: 0,
        enh: 0,
      },
      shield: {
        total: 0,
        base: 0,
        enh: 0,
        misc: 0,
      },
      misc: {
        total: 0,
      },
    };

    this.attributes.init.bonus = 0;

    this.attributes.cmb = {
      bonus: 0,
      total: 0,
      value: 0,
    };

    for (const maneuver of pf1.registry.actions.maneuver.keys()) {
      this.attributes.cmb[maneuver] = 0;
    }

    this.attributes.mDex = { armorBonus: 0, shieldBonus: 0 };

    this.attributes.damage = {
      general: 0,
      weapon: 0,
      natural: 0,
      melee: 0, // Melee weapon
      meleeAll: 0,
      ranged: 0, // Ranged weapon
      rangedAll: 0,
      thrown: 0, // Thrown weapon
      spell: 0,
      shared: 0,
    };

    this.attributes.woundThresholds = {
      level: 0,
      mod: 0,
      penaltyBase: 0,
      penalty: 0,
    };
  }

  /**
   * @internal
   */
  _prepareTraits() {
    const traits = this.traits;

    const traitsMap = [
      ["di", pf1.registry.damageTypes],
      ["dv", pf1.registry.damageTypes],
      ["ci", pf1.config.conditionTypes],
      ["armorProf", pf1.config.armorProficiencies],
      ["weaponProf", pf1.config.weaponProficiencies],
      ["languages", pf1.config.languages],
      ["creatureTypes", pf1.config.creatureTypes],
      ["creatureSubtypes", pf1.config.creatureSubtypes],
    ];

    for (const [key, labels] of traitsMap) {
      traits[key] = new pf1.components.Trait(traits[key], labels);
    }
  }

  /**
   * Prepare traits.senses
   */
  _prepareSenses() {
    for (const [senseId, sense] of Object.entries(this.traits.senses)) {
      if (typeof sense !== "object") continue;

      switch (senseId) {
        case "ll":
          break;
        default:
          sense.total = sense.value ?? 0;
          break;
      }
    }
  }

  /** @inheritDoc */
  _prepareIntermediateData() {
    const carriedWeight = Math.max(0, this.parent.getCarriedWeight());
    this.attributes.encumbrance.carriedWeight = pf1.utils.limitPrecision(carriedWeight, 1);
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();

    // Set quadruped state
    this.attributes.quadruped ??= this.parent.race?.system.quadruped ?? false;

    this._finalizeTraits();

    // Add extra creature type info
    const creatureTypes = this.traits.creatureTypes.standard;
    this.traits.humanoid = creatureTypes.has("humanoid");
    this.traits.undead = creatureTypes.has("undead");
    this.traits.construct = creatureTypes.has("construct");
    this.traits.living = !this.traits.undead && !this.traits.construct;
    // Add incorporeal status if they have incorporeal creature type or subtype
    const creatureSubtypes = this.traits.creatureSubtypes?.standard;
    const customSubtypes = this.traits.creatureSubtypes?.custom;
    const hasIncorporealCustomSubtype = customSubtypes instanceof Set
      && [...customSubtypes].some((s) => String(s).trim().toLowerCase() === "incorporeal");
    if (
      creatureTypes.has("incorporeal")
      || creatureSubtypes?.has("incorporeal")
      || hasIncorporealCustomSubtype
    ) {
      this.parent.statuses.add("incorporeal");
    }
  }

  /**
   * Prepare natural reach for melee range and for reach weapons.
   *
   * @protected
   */
  _prepareNaturalReach() {
    // Prepare base natural reach
    const { reach } = this.traits;
    const prevMelee = Number.isFinite(reach.total?.melee) ? reach.total.melee : 0;
    const prevReach = Number.isFinite(reach.total?.reach) ? reach.total.reach : 0;
    const prevBaseMelee = Number.isFinite(reach.base?.melee) ? reach.base.melee : 0;
    const prevBaseReach = Number.isFinite(reach.base?.reach) ? reach.base.reach : 0;

    reach.base = pf1.documents.ActorPF.getReach(this.traits.size.value, this.traits.stature);

    const hasSetOverride = (path) => {
      const setMap = this.parent?.changeOverrides?.[path]?.set;
      if (!setMap) return false;
      return Object.values(setMap).some((entry) => entry?.value !== null && entry?.value !== undefined);
    };

    // Preserve reach modifiers applied during change resolution (RE-005: Long Arm, Lunge, Fluid Form)
    const meleeDelta = prevMelee - prevBaseMelee;
    const reachDelta = prevReach - prevBaseReach;

    reach.natural = { ...reach.base };
    reach.total = {
      melee: hasSetOverride("system.traits.reach.total.melee") ? prevMelee : reach.base.melee + meleeDelta,
      reach: hasSetOverride("system.traits.reach.total.reach") ? prevReach : reach.base.reach + reachDelta,
    };
  }

  /**
   * Populate creature type flags (`humanoid`, `undead`, `construct`, `living`) early enough
   * for `_prepareChangeFlags()` and `_prepareChanges()`, inspecting both `traits.creatureTypes`
   * and active racial-HD class tags (`"undead"` / `"construct"`).
   *
   * @protected
   */
  _prepareCreatureTypeTraits() {
    if (this.parent?.items) {
      this._finalizeTraits();
    }

    const creatureTypes = this.traits?.creatureTypes?.standard;
    let isHumanoid = Boolean(creatureTypes?.has?.("humanoid"));
    let isUndead = Boolean(creatureTypes?.has?.("undead"));
    let isConstruct = Boolean(creatureTypes?.has?.("construct"));

    if (this.parent?.items) {
      for (const item of this.parent.items) {
        if (item.isActive === false) continue;
        if (item.type === "class" && item.subType === "racial") {
          const tag = String(item.system?.tag ?? "").trim().toLowerCase();
          switch (tag) {
            case "undead":
              isUndead = true;
              break;
            case "construct":
              isConstruct = true;
              break;
            case "humanoid":
              isHumanoid = true;
              break;
          }
        }
      }
    }

    if (creatureTypes instanceof Set) {
      if (isUndead) creatureTypes.add("undead");
      if (isConstruct) creatureTypes.add("construct");
    }

    if (this.traits) {
      this.traits.humanoid = isHumanoid;
      this.traits.undead = isUndead;
      this.traits.construct = isConstruct;
      this.traits.living = !isUndead && !isConstruct;
    }
  }

  /**
   * Propagate evaluated negative AC changes to CMD and Flat-Footed CMD (RE-006).
   *
   * Upstream applyChanges() resolves change.getTargets() prior to change.evaluate(),
   * so negative AC changes with non-CMD-default types miss CMD during change application.
   * Routes evaluated AC-to-CMD penalties through `reduceLegacyChanges` for canonical
   * `sourceKey` deduplication and guards `cmdOnlyTypes` on `ffDenies` (Uncanny Dodge).
   *
   * @protected
   */
  _propagateAcPenaltiesToCmd() {
    const changes = this.parent?.changes;
    if (!changes) return;

    const preEvaluated = this.parent._preEvaluatedNegativeAc;
    const cmdAlwaysBoth = new Set([
      "deflection",
      "circumstance",
      "insight",
      "luck",
      "morale",
      "profane",
      "sacred",
      "penalty",
    ]);
    const cmdOnlyTypes = new Set(["dodge", "haste"]);
    const ffDenies = typeof this.parent?.getFlatFootedDeniesDex === "function"
      ? this.parent.getFlatFootedDeniesDex()
      : true;

    const appliedCmdPenalties = [];
    const missedCmdPenalties = [];
    const appliedFfCmdPenalties = [];
    const missedFfCmdPenalties = [];

    for (const ch of changes) {
      if (ch.isActive === false || ch.operator !== "add") continue;
      if (typeof ch.value !== "number" || !Number.isFinite(ch.value)) continue;
      const isNegativePenalty = ch.value < 0 || (ch.type === "penalty" && ch.value > 0);
      if (!isNegativePenalty) continue;

      if (ch.target === "cmd") {
        const entry = toLegacyReducerEntry(ch);
        appliedCmdPenalties.push(entry);
        if (!cmdOnlyTypes.has(ch.type) || !ffDenies) {
          appliedFfCmdPenalties.push(entry);
        }
        continue;
      }

      if (ch.target === "ffcmd") {
        appliedFfCmdPenalties.push(toLegacyReducerEntry(ch));
        continue;
      }

      if (ch.target !== "ac") continue;
      if (ch.type === "size") continue; // PF1e CRB p. 199: CMD uses its own Special Size Modifier, never AC size penalty

      const entry = toLegacyReducerEntry(ch);
      const wasPreEval = Boolean(preEvaluated?.has(ch.uniqueId));
      const alwaysBoth = cmdAlwaysBoth.has(ch.type) || ch.type === undefined;
      const isCmdOnly = cmdOnlyTypes.has(ch.type);

      if (wasPreEval || alwaysBoth || isCmdOnly) {
        appliedCmdPenalties.push(entry);
      }
      else {
        missedCmdPenalties.push(entry);
      }

      if (wasPreEval || alwaysBoth || (!ffDenies && isCmdOnly)) {
        appliedFfCmdPenalties.push(entry);
      }
      else if (!isCmdOnly || ffDenies) {
        missedFfCmdPenalties.push(entry);
      }
    }

    if (missedCmdPenalties.length > 0) {
      const prevTotal = reduceLegacyChanges(appliedCmdPenalties, {
        targetPath: "system.attributes.cmd.total",
      }).total;
      const nextTotal = reduceLegacyChanges([...appliedCmdPenalties, ...missedCmdPenalties], {
        targetPath: "system.attributes.cmd.total",
      }).total;
      this.attributes.cmd.total += nextTotal - prevTotal;
    }

    if (missedFfCmdPenalties.length > 0) {
      const prevFfTotal = reduceLegacyChanges(appliedFfCmdPenalties, {
        targetPath: "system.attributes.cmd.flatFootedTotal",
      }).total;
      const nextFfTotal = reduceLegacyChanges([...appliedFfCmdPenalties, ...missedFfCmdPenalties], {
        targetPath: "system.attributes.cmd.flatFootedTotal",
      }).total;
      this.attributes.cmd.flatFootedTotal += nextFfTotal - prevFfTotal;
    }
  }

  /**
   * Finalize preparing armor, weapon, and language proficiencies and other traits.
   *
   * @protected
   */
  _finalizeTraits() {
    const items = this.parent.items.filter((i) => i.isActive);

    for (const key of pf1.const.traitKeys) {
      const trait = this.traits[key];
      if (!trait) continue;

      for (const item of items) {
        const itemTrait = item.system[key];
        if (!itemTrait) continue;
        if (itemTrait.empty) continue;

        for (const traitId of itemTrait.standard) {
          trait.standard.add(traitId);
        }

        for (const name of itemTrait.custom) {
          trait.custom.add(name);
        }
      }
    }
  }

  /**
   * Prepare spellcasting entries
   *
   * @internal
   */
  _prepareSpellcasting() {
    const profiles = this.spells;
    if (!profiles) return;

    for (const profile of Object.values(profiles)) {
      profile.prepareBaseData();
    }
  }

  /**
   * Finalize spellcasting info
   *
   * @internal
   */

  _finalizeSpellcasting() {
    const profiles = this.parent.itemTypes.spellcasting;
    if (!profiles?.length) return;

    let rollData = this.parent.getRollData({ refresh: true });

    // Set spellcasting info
    for (const profile of profiles) {
      rollData = { ...rollData }; // Shallow top-level copy to remove need for clean-up.
      profile.system.finalizeData(rollData);
    }
  }

  /**
   * Checks if there's any matching proficiency
   *
   * @protected
   * @param {pf1.document.item.ItemPF<pf1.models.item.EquipmentModel>} item - The item to check for.
   * @returns {boolean} Whether the actor is proficient with that item.
   */
  hasArmorProficiency(item) {
    // Check for item type
    if (item.type !== "equipment" || !item.system.isArmor) return true;

    /** @type {TraitData} */
    const aprof = this.traits?.armorProf;
    if (!aprof) return false;

    // Base proficiency
    if (aprof.total.has(item.baseArmorProficiency)) return true;

    // Base types with custom proficiencies
    if (aprof.custom.size === 0) return false;

    /** @type {string[]} */
    const baseTypes = item.system.baseTypes ?? [];
    return baseTypes.some((type) => aprof.custom.has(type));
  }

  /**
   * Test if actor is proficient with specified weapon.
   *
   * @remarks
   * - Natural attacks incorrectly do not count as proficient.
   *
   * @protected
   * @param {pf1.documents.ItemPF} item - Item to test
   * @param {object} [options] - Additional options
   * @param {boolean} [options.override=true] - Allow item's proficiency override to influence the result.
   * @returns {boolean} - Proficiency state
   */
  hasWeaponProficiency(item, { override = true } = {}) {
    if (override && item.system.proficient) return true; // Explicitly marked as proficient

    /** @type {TraitData} */
    const wprof = this.traits?.weaponProf;
    if (!wprof) return false;

    // Match basic proficiencies, e.g. simple and martial (only present on weapons)
    // TODO: Make the item identify it's own weapon type
    let category;
    if (item.type === "weapon") {
      category = item.subType;
    }
    else if (item.type === "attack") {
      const subtype = item.subType;
      if (subtype === "natural") return true; // Natural weapons are always proficient
      category = subtype === "weapon" ? item.system.weapon?.category : null;
    }
    if (wprof.standard.has(category)) return true;

    // Match base types
    if (wprof.custom.size === 0) return false;
    const baseTypes = item.system.baseTypes ?? [];
    return baseTypes.some((type) => wprof.custom.has(type));
  }

  // GENERIC INTERFACES

  /** @inheritDoc */
  getDefenses() {
    return {
      dr: this.traits.dr,
      er: this.traits.eres,
      di: this.traits.di,
      dv: this.traits.dv,
      h: this.traits.hardness,
      ci: this.traits.ci.total,
    };
  }

  /**
   * Handler for character healing during rest.
   *
   * @see {@link https://www.aonprd.com/Rules.aspx?ID=170 Core p. 191 - Injury and Death > Healing}
   * @see {@link https://www.aonprd.com/Skills.aspx?ItemName=Heal Core p. 98 - Heal Skill}
   * @see {@link https://www.aonprd.com/Rules.aspx?ID=1277 Ultimate Campaign p. 86 - Downtime Activities > Rest}
   *
   * @protected
   * @param {object} options Resting options.
   * @returns {object} Update data object
   */
  onRestUpdate(options = {}) {
    // Bestiary 1 pp. 307, 309: Non-living creatures (Undead and Constructs) do not naturally heal HP on rest.
    if (this.traits?.living === false || this.traits?.undead || this.traits?.construct) {
      return {};
    }

    const hp = this.attributes.hp,
      wounds = this.attributes?.wounds,
      vigor = this.attributes?.vigor;

    const { hours, longTermCare } = options;
    const updateData = {};

    /** @type {number} */
    const hd = this.attributes.hd.total;

    // Base healing
    // Full night's rest (8 hours)
    // Time is not actually checked as there are items and abilities that can alter it.
    const heal = {
      hp: hd,
      abl: 1, // 1 per day
      nonlethal: hours * hd,
      vigor: vigor?.max ?? 0,
      wounds: wounds?.max > 0 ? 1 : 0,
    };

    // -- Normal Hit Points ---

    // Full day of resting
    if (hours >= 24) {
      heal.hp *= 2; // Doubled
      heal.wounds = Math.max(1, Math.floor(hd / 2)); // not additive, replaces 1 with half HD. Min 1 despite the rules not saying so, to not have longer resting impede healing.
      heal.abl = 2; // 2 per day
    }
    // TODO: Multiple days of resting
    // How to do partial day plus multiple?

    // Long term care
    // Double healing for everything
    if (longTermCare === true) {
      heal.hp *= 2;
      heal.wounds *= 2;
      heal.abl *= 2;
    }

    updateData["system.attributes.hp.value"] = Math.min(hp.value + heal.hp, hp.max);
    updateData["system.attributes.hp.nonlethal"] = Math.max(0, (hp.nonlethal || 0) - heal.nonlethal);
    for (const [key, abl] of Object.entries(this.abilities)) {
      updateData[`system.abilities.${key}.damage`] = Math.max(0, abl.damage - heal.abl);
    }

    // --- Wounds & Vigor ---

    // Secondary actors don't use W&V rules
    if (wounds?.max && vigor?.max) {
      updateData["system.attributes.wounds.value"] = Math.min(wounds.value + heal.wounds, wounds.max);
      updateData["system.attributes.vigor.value"] = Math.min(vigor.value + heal.vigor, vigor.max);
    }

    return foundry.utils.expandObject(updateData);
  }

  /** ̣{@inheritDoc pf1.documents.ActorPF} */
  _refreshDerivedData() {
    // Refresh ability scores
    for (const ability of Object.values(this.abilities)) {
      if (ability.value === null) {
        ability.total = null;
        ability.base = null;
        ability.undrained = null;
      }
      else {
        // Refresh modifier
        ability.mod = pf1.utils.getAbilityModifier(ability.total, ability);
      }
    }

    // Reset maximum dexterity bonus
    this.attributes.maxDexBonus = null;
    this.abilities.dex.maxBonus = this.abilities.dex.mod;

    // Compute encumbrance
    this._computeEncumbrance();
    const { encumbrance } = this.attributes;

    // Apply armor penalties
    const gear = this._applyArmorPenalties();

    // Set armor check penalty
    this.attributes.acp.encumbrance = encumbrance.acp;
    this.attributes.acp.gear = gear.acp.total;
    this.attributes.acp.total = Math.max(encumbrance.acp, gear.acp.total);
    // Broken gear affects only skills
    this.attributes.acp.skill = Math.max(encumbrance.acp, gear.acp.skill);

    // Set maximum dexterity bonus
    if (encumbrance.maxDex != null || gear.maxDex.total != null) {
      this.attributes.maxDexBonus = Math.min(encumbrance.maxDex ?? Infinity, gear.maxDex.total ?? Infinity);
      this.abilities.dex.maxBonus = Math.min(this.abilities.dex.maxBonus, this.attributes.maxDexBonus);
    }

    // Refresh wound threshold level/penalty (without mutating targets) so built-in
    // `-@attributes.woundThresholds.penalty` MetaChanges evaluate with live penalties during applyChanges().
    if (this.attributes.hp?.max > 0 && typeof this.parent?.updateWoundThreshold === "function") {
      this.parent.updateWoundThreshold({ applyTargets: false });
    }
  }

  /**
   * Computes armor penalties for this actor.
   *
   * @internal
   * @returns {MobilityPenaltyResult} The resulting penalties from armor.
   */
  _applyArmorPenalties() {
    const result = this.parent._getEquipmentEffects();

    this.attributes.acp.gear = result.acp.total;
    this.attributes.acp.attackPenalty = result.acp.attack.total;

    return result;
  }

  /**
   * Computes encumbrance values for this actor.
   *
   * @internal
   * @returns {MobilityPenaltyResult} The resulting penalties from encumbrance.
   */
  _computeEncumbrance() {
    const { encumbrance } = this.attributes;

    this._computeCarryCapacity();

    const encLevels = pf1.config.encumbranceLevels;
    const overloadedLevel = encLevels.overloaded ?? 3;

    // Determine load level (CRB p. 170: > heavy load is overloaded)
    encumbrance.level = encLevels.light;
    encumbrance.overloaded = false;
    if (encumbrance.carriedWeight > encumbrance.levels.heavy) {
      encumbrance.level = overloadedLevel;
      encumbrance.overloaded = true;
    }
    else if (encumbrance.carriedWeight > encumbrance.levels.medium) {
      encumbrance.level = encLevels.heavy;
    }
    else if (encumbrance.carriedWeight > encumbrance.levels.light) {
      encumbrance.level = encLevels.medium;
    }

    switch (encumbrance.level) {
      case encLevels.medium:
        encumbrance.acp = 3;
        encumbrance.maxDex = 3;
        break;
      case encLevels.heavy:
        encumbrance.acp = 6;
        encumbrance.maxDex = 1;
        break;
      case overloadedLevel:
        encumbrance.acp = 6;
        encumbrance.maxDex = 0;
        break;
      default:
        encumbrance.acp = 0;
        encumbrance.maxDex = null;
    }
  }

  /**
   * Calculate current carry capacity limits.
   *
   * @deprecated - Only for backwards compatibiltiy with ActorPF#getCarryCapacity(). To be removed with PF1 v13.
   * @category Deprecated
   * @returns {{light:number,medium:number,heavy:number}} - Capacity info
   */
  getCarryCapacity() {
    // Determine carrying capacity
    const carryCapacity = this.carryCapacity;
    // TODO: Make the carry ability score configurable
    const carryStr = carryCapacity.bonus.total;
    let carryMultiplier = carryCapacity.multiplier.total;
    const size = pf1.utils.Size.getKey(this.traits.size.value);
    if (this.attributes.quadruped) carryMultiplier *= pf1.config.encumbranceMultipliers.quadruped[size];
    else carryMultiplier *= pf1.config.encumbranceMultipliers.normal[size];
    const table = pf1.config.encumbranceLoads;
    let heavy = computeCarryHeavyLoad(carryStr, carryMultiplier, table);

    // Convert to world unit system
    // TODO: Do not pre-convert
    heavy = pf1.utils.convertWeight(heavy);

    return {
      light: Math.floor(heavy / 3),
      medium: Math.floor((heavy / 3) * 2),
      heavy,
    };
  }

  _computeCarryCapacity() {
    // Determine carrying capacity
    const capacity = this.carryCapacity;
    // TODO: Make the carry ability score configurable
    const carryStr = capacity.bonus.total;
    let carryMultiplier = capacity.multiplier.total;
    const size = pf1.utils.Size.getKey(this.traits.size.value);
    if (this.attributes.quadruped) carryMultiplier *= pf1.config.encumbranceMultipliers.quadruped[size];
    else carryMultiplier *= pf1.config.encumbranceMultipliers.normal[size];
    const table = pf1.config.encumbranceLoads;
    const heavy = computeCarryHeavyLoad(carryStr, carryMultiplier, table);

    // Set levels
    const levels = this.attributes.encumbrance.levels;

    levels.heavy = heavy;
    levels.overhead = heavy;
    levels.light = Math.floor(heavy / 3);
    levels.medium = Math.floor((heavy / 3) * 2);
    levels.carry = heavy * 2;
    levels.drag = heavy * 5;
  }

  /**
   * @internal
   * @returns {number} - Total coin weight in lbs
   */
  getCoinWeight() {
    const divisor = game.settings.get(PF1CONST.SYSTEM_ID, "coinWeight");
    if (!divisor) return 0;

    let totalCoins = 0;
    for (const coins of Object.values(this.currency)) {
      totalCoins += coins ?? 0;
    }

    return Math.floor(totalCoins / divisor);
  }

  /** @inheritDoc  */
  _prepareChanges(changes) {
    // Sort classes so data prep matches the order users see them in.
    const allClasses = this.parent.itemTypes.class.sort((a, b) => a.sort - b.sort);

    this._prepareHealth(allClasses, changes);

    // Ability Scores
    for (const a of Object.keys(this.abilities)) {
      // Ability Drain (CRB p. 555: drain cannot reduce an ability score below 0)
      const drainChange = new pf1.models.components.MetaChange({
        formula: `-@abilities.${a}.drain`,
        target: `~${a}Drain`,
        type: "untyped",
        flavor: _loc("PF1.AbilityScore.Drain"),
        priority: -750,
      });
      drainChange.constraints = {
        min: 0,
      };

      // Base
      changes.push(
        new pf1.models.components.MetaChange({
          formula: `@abilities.${a}.value`,
          target: a,
          type: "base",
          flavor: pf1.config.bonusTypes.base,
        }),
        drainChange,
        // Ability penalty (uniformly non-positive so it stacks with condition penalties & subtracts under W&V)
        new pf1.models.components.MetaChange({
          formula: `-@abilities.${a}.userPenalty`,
          target: `${a}Pen`,
          type: "untyped",
          flavor: _loc("PF1.AbilityScore.Penalty"),
          priority: 0,
        }),
      );
    }

    // Add class data to saving throws
    const useFractional = pf1.settings.fractional;
    for (const [saveId, save] of Object.entries(this.attributes.savingThrows)) {
      save.total = save.base ?? 0;

      if (useFractional) {
        // Exact integer-sixth fractional save accumulation (Pathfinder Unchained p. 96)
        const { baseTotal, hasGoodSave } = computeExactFractionalSaveTotal(allClasses, saveId);
        changes.push(
          new pf1.models.components.MetaChange({
            formula: baseTotal,
            target: saveId,
            type: "untypedPerm",
            flavor: _loc("PF1.ModifierType.base"),
            builtIn: true,
          }),
        );

        // Fractional bonus +2 when at least one class with hitDice > 0 has a good save
        if (hasGoodSave) {
          const goodSaveFormula = pf1.config.classFractionalSavingThrowFormulas.goodSaveBonus;
          const total = RollPF.safeRollSync(goodSaveFormula).total;
          changes.push(
            new pf1.models.components.MetaChange({
              formula: total,
              target: saveId,
              type: "untypedPerm",
              flavor: _loc("PF1.SavingThrow.GoodBonus"),
              builtIn: true,
            }),
          );
        }
      }
      else {
        for (const cls of allClasses) {
          const saveEntry = cls.system.savingThrows[saveId];
          const hasExplicitHd = cls.system.hitDice !== undefined || cls.system.level !== undefined;
          const clsHd = cls.system.hitDice ?? cls.system.level ?? 0;
          const base = (hasExplicitHd && !(clsHd > 0) && saveEntry.value !== "custom") ? 0 : saveEntry.base;

          // Add per class change
          changes.push(
            new pf1.models.components.MetaChange({
              formula: base,
              target: saveId,
              type: "untypedPerm",
              flavor: cls.name,
              builtIn: true,
            }),
          );
        }
      }
    }

    // Construct size bonus HP (Bestiary 1 p. 307: Sm +10, Med +20, Lg +30, Huge +40, Grg +60, Col +80)
    // Skip if an active embedded item (such as the Construct racial-HD class) already provides size-based Construct mhp.
    if (this.traits?.construct) {
      let hasBakedConstructSizeHp = false;
      if (this.parent?.items) {
        for (const item of this.parent.items) {
          if (item.isActive === false) continue;
          const itemChanges = item.changes ?? item.system?.changes;
          if (!itemChanges) continue;
          const changeList = typeof itemChanges[Symbol.iterator] === "function"
            ? itemChanges
            : Object.values(itemChanges);
          const isConstructRacialClass = item.type === "class"
            && item.subType === "racial"
            && String(item.system?.tag ?? "").trim().toLowerCase() === "construct";
          for (const ch of changeList) {
            if (ch?.target !== "mhp") continue;
            const formulaStr = String(ch.formula ?? "");
            if (isConstructRacialClass || formulaStr.includes("@size")) {
              hasBakedConstructSizeHp = true;
              break;
            }
          }
          if (hasBakedConstructSizeHp) break;
        }
      }

      if (!hasBakedConstructSizeHp) {
        changes.push(
          new pf1.models.components.MetaChange({
            formula: "max(0, @size - 2) * 10 + max(0, @size - 6) * 10",
            operator: "add",
            target: "mhp",
            type: "untypedPerm",
            flavor: pf1.config.creatureTypes?.construct ?? _loc("PF1.CreatureTypes.construct"),
            builtIn: true,
          }),
        );
      }
    }

    // Add Constitution to HP
    /** @type {AbilityId} */
    const hpAbility = this.attributes.hpAbility;
    if (hpAbility) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: "@attributes.hpAbility.mod * @attributes.hd.total",
          operator: "add",
          target: "mhp",
          type: "base",
          flavor: pf1.config.abilities[hpAbility],
          builtIn: true,
        }),
      );

      if (!this.attributes.wounds?.base) {
        changes.push(
          // > a creature has a number of wound points equal to twice its Constitution score.
          new pf1.models.components.MetaChange({
            formula: "@attributes.hpAbility.undrained * 2",
            operator: "add",
            target: "wounds",
            type: "base",
            flavor: pf1.config.abilities[hpAbility],
            builtIn: true,
          }),
          // > It also has a wound threshold equal to its Constitution score.
          new pf1.models.components.MetaChange({
            formula: "@attributes.hpAbility.undrained",
            operator: "add",
            target: "woundThreshold",
            type: "base",
            flavor: pf1.config.abilities[hpAbility],
            builtIn: true,
          }),
          // https://www.aonprd.com/Rules.aspx?ID=1157
          // >  For each point of Constitution damage a creature takes, it loses 2 wound points
          new pf1.models.components.MetaChange({
            formula: "-(@attributes.hpAbility.damage * 2)",
            operator: "add",
            target: "wounds",
            type: "untyped",
            flavor: _loc("PF1.AbilityScore.Damage"),
            builtIn: true,
          }),
          // > When a creature takes a penalty to its Constitution score or its Constitution is drained,
          // > it loses 1 wound point per point of drain or per penalty
          new pf1.models.components.MetaChange({
            formula: "@attributes.hpAbility.penalty", // no minus since penalty is negative inherently
            operator: "add",
            target: "wounds",
            type: "untyped",
            flavor: _loc(`PF1.AbilityScores.${hpAbility}.Penalty`),
            builtIn: true,
          }),
          new pf1.models.components.MetaChange({
            formula: "-@attributes.hpAbility.drain",
            operator: "add",
            target: "wounds",
            type: "untyped",
            flavor: _loc("PF1.AbilityScore.Drain"),
            builtIn: true,
          }),
        );
      }
    }

    // Add skill changes
    /**
     * @param {pf1.documents.ItemPF<pf1.models.item.SkillModel>} skill
     * @param {string} target
     */
    const addSkillChanges = (skill) => {
      const fid = skill.system.fullIdentifier;

      // Primary skills should omit subskills
      const target = skill.system.grouping ? `skill.${fid}` : `skill.~${fid}`;

      const { rank, ability } = skill.system;
      if (rank > 0) {
        changes.push(
          new pf1.models.components.MetaChange({
            formula: rank,
            value: rank,
            target,
            type: "base",
            operator: "add",
            flavor: _loc("PF1.Skill.Rank.many"),
          }),
        );
        if (skill.system.cs) {
          changes.push(
            new pf1.models.components.MetaChange({
              formula: pf1.config.classSkillBonus,
              value: pf1.config.classSkillBonus,
              target,
              type: "untyped",
              operator: "add",
              flavor: _loc("PF1.Skill.CS.Label"),
            }),
          );
        }
      }

      // Add ability modifier
      if (ability) {
        changes.push(
          new pf1.models.components.MetaChange({
            formula: `@abilities.${ability}.mod`,
            target,
            operator: "add",
            type: "untyped",
            flavor: pf1.config.abilities[ability] || ability,
            builtIn: true,
            priority: -10, // Stat buffing items don't work correctly without this
          }),
        );
      }

      // Add Armor Check Penalty
      if (skill.system.acp) {
        changes.push(
          new pf1.models.components.MetaChange({
            formula: "-@attributes.acp.skill",
            target,
            type: "untyped",
            operator: "add",
            flavor: _loc("PF1.ACP.Label"),
          }),
        );
      }
    };

    for (const skill of this.parent.itemTypes.skill) {
      addSkillChanges(skill);
    }

    // Add base attack modifiers shared by all attacks
    // BAB to attack
    changes.push(
      new pf1.models.components.MetaChange({
        _id: "_bab", // HACK: Force ID to be special
        formula: "@attributes.bab.total",
        operator: "add",
        target: "~attackCore",
        type: "untypedPerm",
        flavor: _loc("PF1.BAB.Label"),
        builtIn: true,
      }),
      // Negative levels to attack
      new pf1.models.components.MetaChange({
        formula: "-@attributes.energyDrain",
        operator: "add",
        target: "~attackCore",
        type: "untypedPerm",
        flavor: _loc("PF1.NegativeLevels"),
        builtIn: true,
      }),
      // ACP to attack
      new pf1.models.components.MetaChange({
        formula: "-@attributes.acp.attackPenalty",
        operator: "add",
        target: "~attackCore",
        type: "untyped",
        flavor: _loc("PF1.ACP.Label"),
        builtIn: true,
      }),
      // Add variables to CMD
      // BAB to CMD
      new pf1.models.components.MetaChange({
        formula: "@attributes.bab.total",
        operator: "add",
        target: "cmd",
        type: "untypedPerm",
        flavor: _loc("PF1.BAB.Label"),
        builtIn: true,
      }),
    );
    // Strength or substitute to CMD
    const strAbl = this.attributes.cmd.strAbility;
    if (strAbl in pf1.config.abilities) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: `@abilities.${strAbl}.mod`,
          target: "cmd",
          type: "untypedPerm",
          flavor: pf1.config.abilities[strAbl],
          builtIn: true,
        }),
      );
    }
    // Negative levels to CMD
    changes.push(
      new pf1.models.components.MetaChange({
        formula: "-@attributes.energyDrain",
        operator: "add",
        target: "cmd",
        type: "untypedPerm",
        flavor: _loc("PF1.NegativeLevels"),
        builtIn: true,
      }),
    );

    // Add Dexterity Modifier to Initiative
    const abl = this.attributes.init.ability;
    if (abl) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: `@abilities.${abl}.mod`,
          operator: "add",
          target: "init",
          type: "untypedPerm",
          priority: -100,
          flavor: pf1.config.abilities[abl],
          builtIn: true,
        }),
      );
    }

    // Add ACP penalty
    if (pf1.config.acpAbilityScores.has(abl)) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: "-@attributes.acp.attackPenalty",
          operator: "add",
          target: "init",
          type: "untyped",
          priority: -100,
          flavor: _loc("PF1.ACP.Label"),
          builtIn: true,
        }),
      );
    }

    // Add Ability modifiers and negative levels to saving throws
    // Ability Mod to Fortitude
    const fortAbl = this.attributes.savingThrows.fort.ability;
    if (fortAbl) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: `@abilities.${fortAbl}.mod`,
          operator: "add",
          target: "fort",
          type: "untypedPerm",
          flavor: pf1.config.abilities[fortAbl],
          builtIn: true,
        }),
      );
    }
    // Ability Mod to Reflex (RE-014: check refAbl, not Initiative abl)
    const refAbl = this.attributes.savingThrows.ref.ability;
    if (refAbl) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: `@abilities.${refAbl}.mod`,
          operator: "add",
          target: "ref",
          type: "untypedPerm",
          flavor: pf1.config.abilities[refAbl],
          builtIn: true,
        }),
      );
    }
    // Ability Mod to Will
    const willAbl = this.attributes.savingThrows.will.ability;
    if (willAbl) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: `@abilities.${willAbl}.mod`,
          operator: "add",
          target: "will",
          type: "untypedPerm",
          flavor: pf1.config.abilities[willAbl],
          builtIn: true,
        }),
      );
    }

    changes.push(
      // Negative level to saves
      new pf1.models.components.MetaChange({
        formula: "-@attributes.energyDrain",
        operator: "add",
        target: "allSavingThrows",
        type: "untyped",
        flavor: _loc("PF1.NegativeLevels"),
        builtIn: true,
      }),
      // Spell Resistance
      new pf1.models.components.MetaChange({
        formula: this.attributes.sr.formula || 0,
        target: "spellResist",
        type: "untyped",
        priority: 1_000,
        flavor: _loc("PF1.CustomBonus"),
        builtIn: true,
      }),
      // Carry capacity strength bonus
      new pf1.models.components.MetaChange({
        formula: "@abilities.str.total",
        target: "carryStr",
        type: "base",
        priority: 0,
        flavor: _loc("PF1.ModifierType.base"),
        builtIn: true,
      }),
      // Carry capacity multiplier
      new pf1.models.components.MetaChange({
        formula: 1,
        target: "carryMult",
        type: "base",
        priority: 1_000,
        flavor: _loc("PF1.ModifierType.base"),
        builtIn: true,
      }),
    );

    // Add armor bonuses from equipment (RE-025: prevent multi-armor max(base)+max(enh) mixing)
    const bestArmorByTarget = { aac: null, sac: null };
    for (const item of this.parent.itemTypes.equipment) {
      if (!item.system.equipped) continue;
      // TODO: Move most of this processing to armors

      // Ignore armor with zero value
      const normalAC = item.system.armor?.value || 0;
      // CRB p. 241: Antimagic Field suppresses magic armor/shield enhancement bonuses while preserving mundane base AC.
      const enhAC = this.parent?._pf1eNextInAntimagicField === true ? 0 : (item.system.armor?.enh || 0);
      if (!(normalAC + enhAC)) continue;

      const isBroken = item.system.isBroken;
      const armorTarget = item.system.subType === "shield" ? "sac" : "aac";
      // Compute broken-adjusted base and enhancement for this specific armor or shield
      const baseAC = isBroken ? Math.floor(normalAC / 2) : normalAC;
      const enhACEffective = isBroken ? Math.floor(enhAC / 2) : enhAC;
      // Adjust broken AC to not cause extra reduction from halving both
      // Proof: 5 / 2 base + 3 / 2 enh = 3, when it should be 8 / 2 = 4
      const brokenAdjust = isBroken ? Math.floor(((normalAC % 2) + (enhAC % 2)) / 2) : 0;
      const finalEnhAC = enhACEffective + brokenAdjust;
      const totalAC = baseAC + finalEnhAC;

      const currentBest = bestArmorByTarget[armorTarget];
      if (
        !currentBest
        || totalAC > currentBest.totalAC
        || (totalAC === currentBest.totalAC && finalEnhAC > currentBest.finalEnhAC)
      ) {
        bestArmorByTarget[armorTarget] = { item, baseAC, finalEnhAC, totalAC, armorTarget };
      }

      // Arcane Spell Failure still applies from all equipped armor and shields
      changes.push(
        new pf1.models.components.MetaChange(
          {
            formula: item.system.spellFailure || 0,
            target: "asf",
            type: "untyped",
          },
          { parent: item },
        ),
      );
    }

    for (const best of Object.values(bestArmorByTarget)) {
      if (!best) continue;
      changes.push(
        new pf1.models.components.MetaChange(
          {
            formula: best.baseAC,
            value: best.baseAC,
            target: best.armorTarget,
            type: "base",
          },
          { parent: best.item },
        ),
        new pf1.models.components.MetaChange(
          {
            formula: best.finalEnhAC,
            value: best.finalEnhAC,
            target: best.armorTarget,
            type: "enh",
          },
          { parent: best.item },
        ),
      );
    }

    // Add fly bonuses or penalties based on maneuverability
    if (pf1.config.flyManeuverabilityModifier) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: `@movement.fly.maneuverability * ${pf1.config.flyManeuverabilityModifier}`,
          target: "skill.fly",
          type: "racial",
          flavor: _loc("PF1.Movement.FlyManeuverability.Label"),
          priority: -1,
        }),
      );
    }

    changes.push(
      // Add swim and climb skill bonuses based on having speeds for them
      new pf1.models.components.MetaChange({
        formula: "(min(1, @movement.climb.total) * 8)",
        operator: "add",
        target: "skill.climb",
        type: "racial",
        priority: -1,
        flavor: _loc("PF1.Movement.Mode.climb"),
      }),
      new pf1.models.components.MetaChange({
        formula: "(min(1, @movement.swim.total) * 8)",
        operator: "add",
        target: "skill.swim",
        type: "racial",
        priority: -1,
        flavor: _loc("PF1.Movement.Mode.swim"),
      }),
      // Negative level to skills
      new pf1.models.components.MetaChange({
        formula: "-@attributes.energyDrain",
        operator: "add",
        target: "skills",
        type: "untypedPerm",
        flavor: _loc("PF1.NegativeLevels"),
        builtIn: true,
      }),
      // Wound Threshold to all skills (runs after mhp changes once woundThresholds.penalty is refreshed)
      new pf1.models.components.MetaChange({
        _id: "_woundThresholdSkills",
        formula: "-@attributes.woundThresholds.penalty",
        operator: "add",
        target: "skills",
        type: "untyped",
        priority: -800,
        flavor: _loc("PF1.WoundThreshold"),
        builtIn: true,
      }),
      // Add size bonuses to various attributes
      // AC
      new pf1.models.components.MetaChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeMods).join(", ") + ")",
        target: "ac",
        type: "size",
        flavor: _loc("PF1.ModifierType.size"),
        builtIn: true,
        priority: -1_000,
      }),
      // Stealth skill
      new pf1.models.components.MetaChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeStealthMods).join(", ") + ")",
        target: "skill.stealth",
        type: "size",
        flavor: _loc("PF1.ModifierType.size"),
        builtIn: true,
        priority: -1_000,
      }),
      // Fly skill
      new pf1.models.components.MetaChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeFlyMods).join(", ") + ")",
        target: "skill.fly",
        type: "size",
        flavor: _loc("PF1.ModifierType.size"),
        builtIn: true,
        priority: -1_000,
      }),
      // CMD
      new pf1.models.components.MetaChange({
        formula: "lookup(@size + 1, 0, " + Object.values(pf1.config.sizeSpecialMods).join(", ") + ")",
        target: "cmd",
        type: "size",
        flavor: _loc("PF1.ModifierType.size"),
        builtIn: true,
        priority: -1_000,
      }),
    );

    // Add age modifiers to attributes
    for (const key of Object.keys(pf1.config.abilities)) {
      const ch = new pf1.models.components.MetaChange({
        formula: pf1.utils.factory.getAgeFormula(key),
        target: key,
        type: "untyped",
        flavor: _loc("PF1.Age"),
        priority: 0,
      });
      ch.constraints = {
        min: 1,
      };
      changes.push(ch);
    }

    // Negative level to hit points and init (CRB pp. 178, 562)
    if (this.attributes.energyDrain > 0) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: "-(@attributes.energyDrain * 5)",
          operator: "add",
          target: "mhp",
          type: "untyped",
          priority: -750,
          flavor: _loc("PF1.NegativeLevels"),
          builtIn: true,
        }),
        new pf1.models.components.MetaChange({
          formula: "-(@attributes.energyDrain * 5)",
          operator: "add",
          target: "vigor",
          type: "untyped",
          priority: -750,
          flavor: _loc("PF1.NegativeLevels"),
          builtIn: true,
        }),
        new pf1.models.components.MetaChange({
          formula: "-@attributes.energyDrain",
          operator: "add",
          target: "init",
          type: "untyped",
          priority: -100,
          flavor: _loc("PF1.NegativeLevels"),
          builtIn: true,
        }),
      );
    }
  }

  /**
   * Calculate maximum health
   *
   * @see {@link _prepareChanges}
   *
   * @internal
   * @param allClasses
   * @param {pf1.models.components.Change[]} changes - Changes to
   */
  _prepareHealth(allClasses, changes) {
    const [racialHD, pcClasses, npcClasses] = Actor.implementation._getCategorizedClasses(allClasses);

    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");
    const actorHealthConfig = healthConfig.getActorConfig(this.parent);

    /**
     * @type {typeof Math.round}
     */
    const round = { up: Math.ceil, nearest: Math.round, down: Math.floor }[healthConfig.rounding];
    const { continuous } = actorHealthConfig;

    /**
     * Add health instance to Changes
     *
     * @param {number} value - Amount of health to add
     * @param {pf1.documents.ItemPF<pf1.models.item.ClassModel>} source - Source item
     */
    function pushHealth(value = 0, source) {
      const fcb = pf1.config.favoredClassTypes.has(source.subType) ? source.system.fc?.hp?.value || 0 : 0;

      // HACK: Do not allow decimals into the change system
      // May cause incorrect values with multiclassing or mix of racial + class levels
      // ... but unless those are proven, this is for the better
      // We have no handling for rounding the final health even, so this likely have resulted weird max HP
      value = round(value);

      changes.push(
        new pf1.models.components.MetaChange({
          formula: value,
          target: "mhp",
          type: "untypedPerm",
          flavor: source.name,
          builtIn: true,
        }),
        new pf1.models.components.MetaChange({
          formula: value,
          target: "vigor",
          type: "untypedPerm",
          flavor: source.name,
          builtIn: true,
        }),
      );
      if (fcb !== 0) {
        changes.push(
          new pf1.models.components.MetaChange({
            formula: fcb,
            target: "mhp",
            type: "untypedPerm",
            flavor: _loc("PF1.Sources.Class.FCB", { class: source.name }),
            builtIn: true,
          }),
          new pf1.models.components.MetaChange({
            formula: fcb,
            target: "vigor",
            type: "untypedPerm",
            flavor: _loc("PF1.Sources.Class.FCB", { class: source.name }),
            builtIn: true,
          }),
        );
      }
    }

    /**
     * Handle manual health for a class
     *
     * @param {pf1.documents.ItemPF<pf1.models.item.ClassModel>} source - Source item
     */
    function manualHealth(source) {
      let health = source.system.hp;
      if (!continuous) health = round(health);

      pushHealth(health, source);
    }

    /**
     * Handle automatic health for a class
     *
     * @param {pf1.documents.ItemPF<pf1.models.item.ClassModel>} source - Class granting health
     * @param {object} config - Class type configuration
     * @param {number} config.rate - Automatic HP rate
     * @param {boolean} config.maximized - Is this class allowed to grant maximized HP
     * @param {object} state - State tracking
     */
    function autoHealth(source, { rate, maximized } = {}, state) {
      const hpPerHD = source.system.hd ?? 0;
      if (hpPerHD === 0) return;

      let health;

      // Mythic
      if (source.subType === "mythic") {
        const hpPerTier = hpPerHD ?? 0;
        if (hpPerTier === 0) return;
        const tiers = source.system.level ?? 0;
        if (tiers === 0) return;
        health = hpPerTier * tiers;
      }
      // Everything else
      else {
        let dieHealth = 1 + (hpPerHD - 1) * rate;
        if (!continuous) dieHealth = round(dieHealth);

        const hitDice = source.system.hitDice;

        let maxedHD = 0;
        if (maximized) {
          maxedHD = Math.min(hitDice, state.maximized.remaining);
          state.maximized.value += maxedHD;
        }
        const maxedHp = maxedHD * hpPerHD;
        const levelHp = Math.max(0, hitDice - maxedHD) * dieHealth;
        health = maxedHp + levelHp;
      }

      pushHealth(health, source);
    }

    /**
     * Compute and push health, tracking the remaining maximized levels.
     *
     * @param {pf1.documents.ItemPF<pf1.models.item.ClassModel>[]} sources - Health source classes
     * @param {object} config - Configuration for this class type
     * @param {boolean} config.auto - Automatic health enabled
     * @param {object} state - State tracker for auto health
     */
    function computeHealth(sources, config, state) {
      if (config.auto) {
        for (const cls of sources) autoHealth(cls, config, state);
      }
      else {
        for (const cls of sources) manualHealth(cls);
      }
    }

    // State tracking
    const state = {
      maximized: {
        value: 0,
        max: healthConfig.maximized,
        get remaining() {
          return this.max - this.value;
        },
      },
    };

    computeHealth(racialHD, actorHealthConfig.classes.racial, state);
    computeHealth(pcClasses, actorHealthConfig.classes.base, state);
    computeHealth(npcClasses, actorHealthConfig.classes.npc, state);
  }

  /**
   * Calculate overland speeds.
   *
   * @protected
   */
  _prepareOverlandSpeeds() {
    for (const speed of Object.values(this.movement)) {
      speed.overland = speed.total > 0 ? pf1.utils.overlandSpeed(speed.total).speed : 0;
    }
  }

  /** @inheritDoc */
  _preparePostChanges() {
    this._prepareNaturalReach();

    /** @type {pf1.documents.ActorPF["changeFlags"]} */
    const chFlags = this.parent.changeFlags;

    // Combine AC types
    for (const k of ["normal", "shield", "natural"]) {
      const v = this.ac[k].total;
      for (const k2 of ["normal", "flatFooted"]) {
        this.attributes.ac[k2].total += v;
      }
    }

    // Round health and enforce minimum 1 HP per Hit Die before negative-level penalties (CRB p. 12)
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const healthConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");
    const round = { up: Math.ceil, nearest: Math.round, down: Math.floor }[healthConfig.rounding];
    for (const k of ["hp", "vigor"]) {
      this.attributes[k].max = round(this.attributes[k].max);
    }
    const hdTotal = Math.max(0, this.attributes.hd?.total ?? 0);
    if (hdTotal > 0) {
      const energyDrainPenalty = Math.max(0, this.attributes.energyDrain || 0) * 5;
      const hpBeforeDrain = this.attributes.hp.max + energyDrainPenalty;
      if (hpBeforeDrain < hdTotal) {
        this.attributes.hp.max = Math.max(hdTotal, hpBeforeDrain) - energyDrainPenalty;
      }
    }

    // Reconcile shared attack base delta without overwriting additional `~attackCore` changes
    const expectedSharedBase = this.attributes.bab.total - this.attributes.acp.attackPenalty - this.attributes.energyDrain;
    let builtInSharedSum = 0;
    if (this.parent?.changes) {
      for (const ch of this.parent.changes) {
        if (
          ch.target === "~attackCore"
          && ch.builtIn === true
          && ch.operator === "add"
          && typeof ch.value === "number"
          && Number.isFinite(ch.value)
        ) {
          builtInSharedSum += ch.value;
        }
      }
    }
    this.attributes.attack.shared = (this.attributes.attack.shared ?? 0) + (expectedSharedBase - builtInSharedSum);

    // Update wound threshold BEFORE finalizing spellcasting so CL and derived totals see live penalties
    this.parent.updateWoundThreshold();

    const profiles = this.parent.itemTypes.spellcasting;
    if (profiles.length) {
      const rollData = this.parent.getRollData({ refresh: true });

      // Set spellcasting info
      for (const profile of profiles) {
        const _rollData = { ...rollData }; // Shallow top-level copy to remove need for clean-up.
        profile.system.finalizeData(_rollData);
      }
    }

    // Propagate evaluated negative AC penalties to CMD & FF-CMD (RE-006)
    this._propagateAcPenaltiesToCmd();

    // Add Dexterity to AC
    // TODO: Move to actual changes
    {
      // get configured ability scores
      const acAbl = this.attributes.ac.normal.ability ?? "dex";
      const acTouchAbl = this.attributes.ac.touch.ability ?? "dex";
      const cmdDexAbl = this.attributes.cmd.dexAbility ?? "dex";
      let acAblMod = this.abilities[acAbl]?.mod ?? 0;
      let acTouchAblMod = this.abilities[acTouchAbl]?.mod ?? 0;
      let cmdDexAblMod = this.abilities[cmdDexAbl]?.mod ?? 0;
      const overloadedLevel = pf1.config.encumbranceLevels?.overloaded ?? 3;
      const isOverloaded = (this.attributes.encumbrance?.level ?? 0) >= overloadedLevel;
      const effLoseDex = (typeof this.parent?.getEffectiveLoseDexToAC === "function"
        ? this.parent.getEffectiveLoseDexToAC()
        : chFlags.has("loseDexToAC")) || isOverloaded;
      const ffLoseDex = typeof this.parent?.getFlatFootedDeniesDex === "function"
        ? this.parent.getFlatFootedDeniesDex()
        : true;
      const effDexZero = typeof this.parent?.hasEffectiveDexZero === "function"
        ? this.parent.hasEffectiveDexZero()
        : false;
      if (effDexZero) {
        if (acAbl === "dex") acAblMod = -5;
        if (acTouchAbl === "dex") acTouchAblMod = -5;
        if (cmdDexAbl === "dex") cmdDexAblMod = -5;
      }
      if (effLoseDex) {
        acAblMod = Math.min(acAblMod, 0);
        acTouchAblMod = Math.min(acTouchAblMod, 0);
        // RE-015: losing Dex to AC also clamps positive Dex and strips positive Dodge/Haste bonuses on CMD/AC in reducer order
        cmdDexAblMod = Math.min(cmdDexAblMod, 0);

        if (this.parent?.changes) {
          const cmdAlwaysBoth = new Set([
            "deflection",
            "circumstance",
            "insight",
            "luck",
            "morale",
            "profane",
            "sacred",
            "penalty",
          ]);
          const cmdApplied = [];
          const acApplied = [];
          const tacApplied = [];
          let hasCmdDodgeOrHaste = false;
          let hasAcHaste = false;
          let hasTacHaste = false;

          for (const ch of this.parent.changes) {
            if (ch.isActive === false || ch.operator !== "add") continue;
            if (typeof ch.value !== "number" || !Number.isFinite(ch.value)) continue;

            const entry = toLegacyReducerEntry(ch);
            switch (ch.target) {
              case "cmd":
                cmdApplied.push(entry);
                if ((ch.type === "dodge" || ch.type === "haste") && ch.value > 0) {
                  hasCmdDodgeOrHaste = true;
                }
                break;
              case "ac":
                // Positive dodge targeting `ac` was already skipped during applyChanges() by change.mjs when dexDenied.
                if (!(ch.type === "dodge" && ch.value > 0)) {
                  acApplied.push(entry);
                  tacApplied.push(entry);
                  if (ch.type === "haste" && ch.value > 0) {
                    hasAcHaste = true;
                    hasTacHaste = true;
                    hasCmdDodgeOrHaste = true;
                  }
                  if (
                    ch.type !== "size"
                    && (cmdAlwaysBoth.has(ch.type) || ch.type === undefined || ch.type === "haste" || ch.type === "dodge")
                  ) {
                    cmdApplied.push(entry);
                  }
                }
                break;
              case "tac":
                if (!(ch.type === "dodge" && ch.value > 0)) {
                  tacApplied.push(entry);
                  if (ch.type === "haste" && ch.value > 0) hasTacHaste = true;
                }
                break;
            }
          }

          if (hasCmdDodgeOrHaste) {
            const beforeCmd = reduceLegacyChanges(cmdApplied, {
              targetPath: "system.attributes.cmd.total",
            }).total;
            const afterCmd = reduceLegacyChanges(
              cmdApplied.filter((e) => !((e.type === "dodge" || e.type === "haste") && e.value > 0)),
              { targetPath: "system.attributes.cmd.total" },
            ).total;
            this.attributes.cmd.total += afterCmd - beforeCmd;
          }

          if (hasAcHaste) {
            const beforeAc = reduceLegacyChanges(acApplied, {
              targetPath: "system.attributes.ac.normal.total",
            }).total;
            const afterAc = reduceLegacyChanges(
              acApplied.filter((e) => !(e.type === "haste" && e.value > 0)),
              { targetPath: "system.attributes.ac.normal.total" },
            ).total;
            const acHasteDelta = afterAc - beforeAc;
            this.attributes.ac.normal.total += acHasteDelta;
            if (!ffLoseDex) {
              this.attributes.ac.flatFooted.total += acHasteDelta;
            }
          }

          if (hasTacHaste) {
            const beforeTac = reduceLegacyChanges(tacApplied, {
              targetPath: "system.attributes.ac.touch.total",
            }).total;
            const afterTac = reduceLegacyChanges(
              tacApplied.filter((e) => !(e.type === "haste" && e.value > 0)),
              { targetPath: "system.attributes.ac.touch.total" },
            ).total;
            this.attributes.ac.touch.total += afterTac - beforeTac;
          }
        }
      }
      const maxDex = this.attributes.maxDexBonus ?? null;
      const cappedAcAblMod = maxDex === null ? acAblMod : Math.min(maxDex, acAblMod);
      const ac = {
        normal: cappedAcAblMod,
        touch: maxDex === null ? acTouchAblMod : Math.min(maxDex, acTouchAblMod),
        flatFooted: ffLoseDex ? Math.min(0, acAblMod) : cappedAcAblMod,
      };
      const cmd = {
        total: cmdDexAblMod,
        flatFootedTotal: ffLoseDex ? Math.min(0, cmdDexAblMod) : cmdDexAblMod,
      };

      for (const [k, v] of Object.entries(ac)) {
        this.attributes.ac[k].abilityMod = v;
        this.attributes.ac[k].total += v;
      }

      this.attributes.cmd.abilityMod = cmdDexAblMod;
      for (const [k, v] of Object.entries(cmd)) {
        this.attributes.cmd[k] += v;
      }
    }

    // Reduce final speed under certain circumstances
    const encumbrance = this.attributes.encumbrance;
    encumbrance.slowed = false;

    const encLevel = encumbrance.level;
    const encLevels = pf1.config.encumbranceLevels;
    const overloadedLevel = encLevels?.overloaded ?? 3;
    const isOverloaded = encLevel >= overloadedLevel;
    encumbrance.overloaded = isOverloaded;

    if (isOverloaded) {
      // CRB p. 170: Overloaded (> heavy load) cannot be bypassed by heavy-load speed exemptions
      encumbrance.slowed = true;
      encumbrance.heavyLoad = true;
    }
    else if (encLevel > 0) {
      if (encLevel >= encLevels.heavy) {
        if (!chFlags.has("noHeavyEncumbrance")) {
          encumbrance.slowed = true;
          encumbrance.heavyLoad = true;
        }
      }
      else if (encLevel >= encLevels.medium) {
        if (!chFlags.has("noMediumEncumbrance")) {
          encumbrance.slowed = true;
          encumbrance.mediumLoad = true;
        }
      }
    }

    const armor = this.parent.equipment.armor;

    // Wearing heavy armor
    if (armor.type === pf1.config.armorTypes.heavy && !chFlags.has("heavyArmorFullSpeed")) {
      encumbrance.slowed = true;
      encumbrance.heavyArmor = true;
    }
    // Wearing medium armor
    else if (armor.type === pf1.config.armorTypes.medium && !chFlags.has("mediumArmorFullSpeed")) {
      encumbrance.slowed = true;
      encumbrance.mediumArmor = true;
    }

    const movement = this.movement;
    for (const move of Object.values(movement)) {
      const speed = move.total;
      // Save speed unaffected by maluses here (not counting negative changes)
      // TODO: Somehow make this ignore additional set operators
      move.unhindered = speed; // @since PF1 v10

      if (isOverloaded && speed > 0) {
        // CRB p. 170: Carrying > heavy load (up to 2x heavy = carry) restricts movement to 5 ft full-round stagger;
        // exceeding 2x heavy prevents moving with the load (0 ft).
        const maxCarry = encumbrance.levels?.carry ?? ((encumbrance.levels?.heavy ?? 0) * 2);
        move.total = encumbrance.carriedWeight > maxCarry ? 0 : Math.min(speed, 5);
      }
      else if (encumbrance.slowed && speed > 0) {
        move.total = pf1.documents.ActorPF.getReducedMovementSpeed(speed);
      }
    }

    // Prepare CMB total
    this.prepareCMB();

    // Enable senses based on flags
    const { senses } = this.traits;
    senses.ll ??= {};
    senses.ll.enabled ||= chFlags.has("lowLightVision");
    senses.si ||= chFlags.has("seeInvisibility");
    senses.sid ||= chFlags.has("seeInDarkness");

    // Set base ability modifier
    for (const abl of Object.values(this.abilities)) {
      const penalty = abl.penalty || 0;
      const damage = abl.damage || 0;
      abl.baseMod = pf1.utils.getAbilityModifier(abl.base, { penalty, damage });
      // Save also unmodified modifier
      abl.unmod = pf1.utils.getAbilityModifier(abl.undrained);
    }

    this._finalizeResistances();
  }

  /**
   * Finalize resistances (ER & DR)
   *
   * @protected
   * @category Deprecated
   */
  _finalizeResistances() {
    const traits = this.traits;
    const actor = this.parent;

    const validItems = actor.items.filter((i) => i.isActive && (i.system.dr?.length || i.system.eres?.length));

    const lazy = {
      _rollData: null,
      get rollData() {
        this._rollData ??= actor.getRollData();
        return this._rollData;
      },
    };

    /**
     * Processes a resistance entry and updates the processed and raw arrays.
     *
     * @param {pf1.documents.ParsedResistanceEntry} entry - Resistance entry to process
     * @param entries
     */
    const processEntry = (entry, entries) => {
      const oldEntry = entries.find((e) => {
        if ((e.operator ?? "or") !== (entry.operator ?? "or")) return false;
        if (e.types.size !== entry.types.size) return false;
        for (const v of e.types) {
          if (!entry.types.has(v)) return false;
        }
        return true;
      });

      if (oldEntry) {
        // Ignore new entry if weaker than old
        if (entry.amount <= oldEntry.amount) return;

        // Remove old otherwise
        entries.findSplice((v) => v === oldEntry);
      }

      entries.push(entry);
    };

    for (const resKey of ["dr", "eres"]) {
      /** @type {Array<pf1.documents.ParsedResistanceEntry>} */
      const trait = traits[resKey];
      if (!trait) continue;

      const entries = trait.map((e) => {
        if (!e.formula?.length) {
          e.amount = 0;
          return e;
        }

        const roll = RollPF.safeRollSync(
          e.formula,
          lazy.rollData,
          { formula: e.formula, actor, entry: e },
          { suppressError: !actor.isOwner },
        );
        e.amount = roll.total;

        return e;
      });

      for (const item of validItems) {
        const itemTrait = item.system[resKey];
        if (!itemTrait?.length) continue;

        for (const traitEntry of itemTrait) {
          processEntry({ ...traitEntry, item }, entries);
        }
      }

      this.traits[resKey] = entries;
    }
  }

  /**
   * Prepare total CMB value.
   *
   * @todo Move all the logic here to the Change system.
   *
   * @protected
   */
  prepareCMB() {
    const shrAtk = this.attributes.attack.shared ?? 0,
      genAtk = this.attributes.attack.general ?? 0,
      size = this.traits.size.value,
      explicitCmbAbl = this._source?.attributes?.cmbAbility,
      isTinyOrSmaller = typeof size === "number" && size <= 2,
      // PF1e CRB p. 198: Tiny, Diminutive, and Fine creatures use Dexterity instead of Strength for CMB unless overridden.
      cmbAbl = (isTinyOrSmaller && (explicitCmbAbl === undefined || explicitCmbAbl === null) && this.attributes.cmbAbility === "str")
        ? "dex"
        : this.attributes.cmbAbility,
      cmbAblMod = this.abilities[cmbAbl]?.mod ?? 0,
      szCMBMod = Object.values(pf1.config.sizeSpecialMods)[size] ?? 0,
      cmbBonus = this.attributes.cmb.bonus ?? 0,
      cmb = shrAtk + genAtk + szCMBMod + cmbBonus + cmbAblMod;
    this.attributes.cmbAbility = cmbAbl;
    this.attributes.cmb.total = cmb;
  }

  /**
   * Called at end of {@link pf1.documents.ActorPF.prepareDerivedData()}
   */
  _finalizeData() {
    this._prepareOverlandSpeeds();

    const natReach = this.traits.reach.total;
    // Ensure reach never becomes negative value
    if (natReach.melee < 0) natReach.melee = 0;
    if (natReach.reach < 0) natReach.reach = 0;
  }

  /** @inheritDoc */
  _prepareChangeFlags() {
    super._prepareChangeFlags();

    // Detect undead/construct creature types before evaluating noAblScore and HP/Fort ability defaults
    this._prepareCreatureTypeTraits();

    const flags = this.parent.changeFlags;

    if (this.traits.ci?.total?.has?.("moraleEffects")) flags.add("immuneToMorale");

    // Bestiary 1 pp. 307, 309: Undead and Constructs have no Constitution score (Con —).
    if (this.traits.undead || this.traits.construct) {
      flags.add("noAblScore.con");
    }

    // Bestiary 1 p. 309 / 316: Undead default HP and Fortitude save ability to Charisma unless explicitly overridden.
    if (this.traits.undead) {
      const explicitHpAbl = this._source?.attributes?.hpAbility;
      if ((explicitHpAbl === undefined || explicitHpAbl === null) && this.attributes.hpAbility === "con") {
        this.attributes.hpAbility = "cha";
      }
      const fortSave = this.attributes.savingThrows?.fort;
      if (fortSave && (fortSave.ability === "con" || fortSave.ability === undefined || fortSave.ability === null)) {
        fortSave.ability = "cha";
      }
    }

    for (const [ablKey, abl] of Object.entries(this.abilities)) {
      const key = `noAblScore.${ablKey}`;
      if (flags.has(key))
        abl.value = null;
      else if (abl.value === null)
        flags.add(key);
    }

    this._applyConditionImmunities();
  }

  /**
   * Apply Condition Immunities
   *
   * Must be called before _prepareChanges() to avoid condition effects from being applied.
   *
   * @experimental
   * @internal
   */
  _applyConditionImmunities() {
    const condImmunities = this.parent.getConditionImmunities();

    const statuses = this.parent.statuses;
    for (const condId of condImmunities) {
      if (statuses.has(condId)) statuses.delete(condId);
    }
  }

  getLabels() {
    const labels = {};

    // Speed
    labels.speed = {};
    for (const [key, obj] of Object.entries(this.movement)) {
      const [value, unit] = pf1.utils.convertDistance(obj.total);
      labels.speed[key] = `${value} ${pf1.config.measureUnitsShort[unit]}`;
    }

    return labels;
  }

  /**
   * Roll basic BAB check
   *
   * @category User
   * @param {pf1.documents.ActorRollOptions} [options] - Additional options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollBAB(options = {}) {
    const actor = this.parent;
    if (!actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }
    const parts = [];

    const token = options.token ?? actor.token;
    const rollOptions = {
      ...options,
      parts,
      subject: { core: "bab" },
      flavor: _loc("PF1.Check", { type: _loc("PF1.BAB.Abbr") }),
      speaker: ChatMessage.getSpeaker({ actor, token }),
    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollBab", "pf1.roll.bab.configure", true, actor, rollOptions) === false) return;
    if (Hooks.call("pf1.roll.bab.configure", actor, rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        rollTermFormula: rollOptions.dice,
        classes: ["roll-bab"],
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const changes = actor.getPathChanges("system.attributes.bab.total");
    Hooks.callAll("pf1.roll.bab.changes", actor, rollOptions, changes);

    // Add changes
    const changeParts = pf1.utils.changes.getHighestChanges(changes)
      .map((c) => c.formulaPart);
    // FIXME: This leaks information to players they shouldn't know about NPCs
    // parts.push(...changeParts);

    // HACK: To deal with above
    const baseBab = computeExactFractionalBabTotal(actor.itemTypes.class, Boolean(pf1.settings?.fractional));
    const simplifiedBabFormula = pf1.utils.formula.simplify([baseBab, ...changeParts].join(" + "));
    parts.push(pf1.utils.formula.combineFlavor(simplifiedBabFormula, _loc("PF1.BAB.Abbr")));

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollBab", "pf1.roll.bab", false, actor, result.message);
      Hooks.callAll("pf1.roll.bab", actor, result);
    }

    return result;
  }

  /**
   * Roll a specific saving throw
   *
   * @example
   * ```js
   * await actor.rollSavingThrow("ref", { skipDialog: true, dice: "2d20kh", bonus: "4" });
   * ```
   *
   * @param {SaveId} saveId - Identifier for saving throw type.
   * @param {pf1.documents.ActorRollOptions} [options={}] - Roll options.
   * @returns {Promise<ReturnType<typeof pf1.dice.d20Roll> | void>} - Result of d20Roll or `void` if the roll was cancelled.
   */
  async rollSave(saveId, options = {}) {
    const actor = this.parent;
    if (!actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    options.skipDialog ??= pf1.utils.internal.getSkipDialog("skipRollDialogs", options.event?.shiftKey);

    // Add contextual notes
    const rollData = actor.getRollData();
    const genericNotes = await actor.getContextNotesParsed(`savingThrow.${saveId}`, { rollData });

    const parts = [];

    // Get base
    const base = this.attributes.savingThrows[saveId]?.base;
    if (base) parts.push(`${base}[${_loc("PF1.ModifierType.base")}]`);

    // Wound Threshold penalty
    if (rollData.attributes.woundThresholds.penalty > 0) {
      const label = pf1.config.woundThresholdConditions[rollData.attributes.woundThresholds.level];
      genericNotes.push({ text: label });
      parts.push(`- @attributes.woundThresholds.penalty[${label}]`);
    }

    // Get relevant conditions if any
    const conditions = actor._getContextConditions(`savingThrow.${saveId}`);
    for (const cond of conditions) genericNotes.push({ text: cond.name });

    const notes = {
      generic: genericNotes,
    };

    const defenseNotes = this._getDefenseNotes({ damageResistances: false });
    foundry.utils.mergeObject(notes, defenseNotes);

    const label = pf1.config.savingThrows[saveId]?.label;

    const token = options.token ?? actor.token;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      flavor: _loc("PF1.SavingThrow.RollLabel", { save: label }),
      subject: { save: saveId },
      notes,
      speaker: ChatMessage.getSpeaker({ actor, token }),
    };

    // Roll saving throw
    if (pf1.utils.internal.callOldHook("pf1PreActorRollSave", "pf1.roll.save", true, this.parent, rollOptions, saveId) === false) return;
    if (Hooks.call("pf1.roll.save.configure", this.parent, saveId, rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        rollTermFormula: rollOptions.dice,
        classes: ["roll-save"],
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const changes = actor.getPathChanges(`system.attributes.savingThrows.${saveId}.total`);
    Hooks.callAll("pf1.roll.save.changes", actor, saveId, rollOptions, changes);

    // Add changes
    const changeParts = pf1.utils.changes.getHighestChanges(changes)
      .map((c) => c.formulaPart);
    parts.push(...changeParts);

    const result = await pf1.dice.d20Roll(rollOptions);

    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollSave", "pf1.roll.save", false, this.parent, result.message, saveId);
      Hooks.callAll("pf1.roll.save", this.parent, saveId, result);
    }

    return result;
  }

  /**
   * Roll an Ability Check
   *
   * @example
   * ```js
   * await actor.system.rollAbility("str");
   * ```
   *
   * @category User
   * @param {AbilityId} abilityId - The ability ID (e.g. "str")
   * @param {pf1.documents.ActorRollOptions} [options={}] - Additional options
   * @returns {ReturnType<typeof pf1.dice.d20Roll>} Object with roll and message properties, or null if cancelled.
   */
  async rollAbility(abilityId, options = {}) {
    const actor = this.parent;

    if (!actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    // Add contextual notes
    const rollData = options.rollData || actor.getRollData();
    const genericNotes = await actor.getContextNotesParsed(`abilityChecks.${abilityId}`, { rollData });

    const label = pf1.config.abilities[abilityId] ?? abilityId;

    const parts = [`@abilities.${abilityId}.mod[${label}]`];

    // HACK: They're not part of the change system properly and are already applied to the ability score,
    // which causes problems here, so we add them only as notes.
    const details = actor.getSourceDetails(`system.abilities.${abilityId}.mod`);
    for (const { value, name } of details) {
      // TODO: Ability modifier should be restored so these can be set to correctly modify the roll
      // parts.push(`${value}[${name}]`);
      genericNotes.push({ text: `${value} ${name}` });
    }

    // Add non-proficient armor check penalty to Strength/Dexterity ability checks (CRB p. 150)
    if (pf1.config.acpAbilityScores.has(abilityId) && this.attributes.acp?.attackPenalty > 0) {
      const acpLabel = _loc("PF1.ACP.Label");
      parts.push(`-@attributes.acp.attackPenalty[${acpLabel}]`);
    }

    // Add negative levels
    if (this.attributes.energyDrain) {
      const label = _loc("PF1.NegativeLevels");
      parts.push(`-@attributes.energyDrain[${label}]`);
    }

    // Wound Threshold penalty
    if (rollData.attributes.woundThresholds.penalty > 0) {
      const label = pf1.config.woundThresholdConditions[rollData.attributes.woundThresholds.level];
      genericNotes.push({ text: label });
      parts.push(`-@attributes.woundThresholds.penalty[${label}]`);
    }

    // Preserve any caller-supplied situational roll parts (e.g., Stabilize negative-HP dying penalty)
    if (Array.isArray(options.parts) && options.parts.length > 0) {
      parts.push(...options.parts.filter((p) => typeof p === "string" && p.length > 0));
    }

    /** @type {pf1.dice.D20RollChatOptions["notes"]} */
    const notes = {
      generic: genericNotes,
      action: [],
    };

    const token = options.token ?? actor.token;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      flavor: options.flavor ?? _loc("PF1.Check", { type: label }),
      subject: { ability: abilityId },
      notes,
      speaker: ChatMessage.getSpeaker({ actor: actor, token }),
      actions: Object.values(pf1.registry.actions.ability.getAbility(abilityId)),
      action: options.action,
    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollAbility", "pf1.roll.ability.configure", true, actor, rollOptions, abilityId) === false) return;
    if (Hooks.call("pf1.roll.ability.configure", actor, abilityId, rollOptions) === false) return;

    let actionId = options.action;
    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        rollTermFormula: rollOptions.dice,
        classes: ["roll-ability"],
      });

      if (formData === null) return;
      rollOptions.formData = formData;

      actionId = formData.action;
    }

    const changePaths = [`system.abilities.${abilityId}.checkMod`];

    // Gather Ability Actions Context notes
    if (actionId) {
      notes.action.push(...await actor.getContextNotesParsed(`abilityAction.${abilityId}.${actionId}`, { rollData }));
      changePaths.push(`system.abilities.${abilityId}.${actionId}`);
    }

    // Gather changes
    const changes = actor.getPathChanges(...changePaths);
    Hooks.callAll("pf1.roll.ability.changes", actor, abilityId, rollOptions, changes);

    // Add changes
    const changeParts = pf1.utils.changes.getHighestChanges(changes)
      .map((c) => c.formulaPart);
    parts.push(...changeParts);

    rollOptions.parts = parts;

    const result = await pf1.dice.d20Roll(rollOptions);
    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollAbility", "pf1.roll.ability", false, actor, result.message, abilityId);
      Hooks.callAll("pf1.roll.ability", actor, abilityId, result);
    }

    return result;
  }

  /**
   * @protected
   * @param {object} [options] Additional options
   * @param {boolean} [options.damageResistances=true] If false, damage resistances (DR, ER) are omitted.
   * @param {boolean} [options.damageVulnerabilities=true] If false, damage vulnerabilities are omitted.
   * @returns {Array<*>} - Header data
   */
  _getDefenseNotes({ damageResistances = true, damageVulnerabilities = true } = {}) {
    const notes = {
      misc: [],
      dr: [],
      eres: [],
      dv: [],
      cr: [],
      immunities: [],
    };

    if (damageResistances) {
      // Damage reduction
      if (this.traits.dr.length) {
        notes.dr = pf1.utils.internal
          .parseResistances(this.actor.system.traits?.dr, "dr")
          .map((text) => ({ text }));
      }

      // Energy resistance
      if (this.traits.eres.length) {
        notes.eres = pf1.utils.internal
          .parseResistances(this.actor.system.traits?.eres, "eres")
          .map((text) => ({ text }));
      }
    }

    // Damage vulnerabilities
    if (damageVulnerabilities) {
      if (this.traits.dv.total.size) {
        notes.dv = this.traits.dv.names.map((text) => ({ text }));
      }
    }

    // Condition resistance
    if (this.traits.cres?.length) {
      const reSplit = pf1.const.re.traitSeparator;
      notes.conditions = this.traits.cres.split(reSplit).map((text) => ({ text }));
    }

    // Immunities
    if (this.traits.di.total.size || this.traits.ci.total.size) {
      notes.immunities = [...this.traits.di.names, ...this.traits.ci.names].map((text) => ({ text }));
    }

    // Spell Resistance
    if (this.attributes.sr.total > 0) {
      notes.misc.push({ text: _loc("PF1.SpellResistance.Note", { value: this.attributes.sr.total }) });
    }

    return notes;
  }

  /**
   * Show defenses in chat
   *
   * @param {object} [options={}] Additional options
   * @param {string | null} [options.messageMode] - The chat message mode; defaults to the user's current preference.
   * @param {pf1.documents.TokenDocumentPF} [options.token] Relevant token if any.
   * @returns {Promise<pf1.documents.ChatMessagePF | void>} - Created message
   */
  async displayDefenseCard({ messageMode = null, token, ...deprecatedOptions } = {}) {
    const actor = this.parent;

    if (!actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    if (deprecatedOptions.rollMode) {
      foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of messageMode", {
        since: "PF1 v12",
        until: "PF1 v13",
      });
      messageMode ||= Roll._mapLegacyRollMode(deprecatedOptions.rollMode);
    }

    messageMode ||= game.settings.get("core", "messageMode");

    const rollData = actor.getRollData();

    // Add contextual notes
    const acNotes = await actor.getContextNotesParsed("ac", { rollData });
    const cmdNotes = await actor.getContextNotesParsed("cmd", { rollData });
    const srNotes = await actor.getContextNotesParsed("sr", { rollData });
    // BUG: No specific saving throw notes are included
    const saveNotes = await actor.getContextNotesParsed("allSavingThrows", { rollData });

    // Add misc data

    // Damage Reduction
    const drNotes = pf1.utils.internal.parseResistances(this.traits?.dr, "dr").map((text) => ({
      text,
    }));

    // Energy Resistance
    const erNotes = pf1.utils.internal.parseResistances(this.traits?.eres, "eres").map((text) => ({ text }));

    // Damage Immunity
    // BUG: All incorrectly clumped with ER
    if (this.traits.di.total.size) {
      const values = [...this.traits.di.names];
      erNotes.push(...values.map((o) => ({ text: _loc("PF1.ImmuneTo", { immunity: o }) })));
    }
    // Damage Vulnerability
    if (this.traits.dv.total.size) {
      const values = [...this.traits.dv.names];
      erNotes.push(...values.map((o) => ({ text: _loc("PF1.VulnerableTo", { vulnerability: o }) })));
    }

    // Conditions
    const conditions = [...actor.statuses]
      .map((id) => pf1.registry.conditions.get(id))
      .filter((c) => c?.showInDefense)
      .map((c) => ({ text: c.name }));

    // Wound Threshold penalty
    const wT = actor.getWoundThresholdData();
    if (wT.valid) {
      const wTlabel = pf1.config.woundThresholdConditions[wT.level];
      acNotes.push({ text: wTlabel });
      cmdNotes.push({ text: wTlabel });
    }

    // Get actor's token
    token ??= actor.token;

    // Create message
    const templateData = {
      actor,
      lite: this._isLite ?? false,
      name: token?.name ?? actor.name,
      tokenUuid: token?.uuid ?? null,
      ac: {
        normal: this.attributes.ac.normal.total,
        touch: this.attributes.ac.touch.total,
        flatFooted: this.attributes.ac.flatFooted.total,
        notes: acNotes,
      },
      cmd: {
        normal: this.attributes.cmd.total,
        flatFooted: this.attributes.cmd.flatFootedTotal,
        notes: cmdNotes,
      },
      misc: {
        hardness: this.traits.hardness,
        sr: this.attributes.sr.total,
        srNotes,
        drNotes,
        erNotes,
        conditions,
      },
      saves: {
        fort: rollData.attributes?.savingThrows?.fort?.total,
        ref: rollData.attributes?.savingThrows?.ref?.total,
        will: rollData.attributes?.savingThrows?.will?.total,
        notes: saveNotes,
      },
    };

    if (this.config?.noManeuvers) {
      delete templateData.cmd;
    }

    // Add regeneration and fast healing
    if ((this.traits?.fastHealing || "").length || (this.traits?.regen || "").length) {
      templateData.regen = {
        regen: this.traits.regen,
        fastHealing: this.traits.fastHealing,
      };
    }

    const messageData = {
      content: await foundry.applications.handlebars.renderTemplate(
        "systems/pf1-next/templates/chat/defense-card.hbs",
        templateData,
      ),
      speaker: ChatMessage.getSpeaker({ actor, token }),
      messageMode,
      system: {
        subject: { info: "defenses" },
      },
      flags: {
        core: {
          canPopout: true,
        },
      },
    };

    // Prevent IC message mode
    if (messageMode === pf1.const.messageMode.ic)
      messageMode = pf1.const.messageMode.public;

    ChatMessage.applyMode(messageData, messageMode);

    return ChatMessage.create(messageData);
  }

  getTokenSize() {
    const key = pf1.utils.Size.getKey(this.traits.size.value);
    if (!key) return super.getTokenSize();

    const size = pf1.config.tokenSizes[key];

    return { ...size };
  }

  /* ------ CRUD ------ */

  /**
   * @hidden
   * @param {object} changed
   * @param {object} context
   * @param {string} userId
   */
  _onUpdate(changed, context, userId) {
    super._onUpdate(changed, context, userId);

    const sourceUser = game.user.id === userId;

    if (changed.flags?.["pf1-next"]?.visionSharing === undefined && changed.flags?.pf1?.visionSharing === undefined) {
      if (changed.system?.traits?.senses !== undefined) {
        let refreshLighting = false;
        if (changed.system.traits.senses.ll) {
          refreshLighting = true;
        }
        this.parent._updateVision(true, refreshLighting);
      }
    }

    // Handle base size change
    // TODO: Combine this test with testing updated items to reduce updates
    if (sourceUser && changed?.system?.traits?.size) {
      this.parent._updateTokenSize();
    }

    this._onDeltaUpdates(context.pf1?.deltas);
  }

  /**
   * Handle Deltas in update context
   *
   * Produces scrolling text for health changes.
   *
   * @param {Promise<object>} deltas
   */
  async _onDeltaUpdates(deltas) {
    if (!deltas) return;

    // TODO: Maybe allow if the token has visible HP bar regardless?
    if (!game.user.isGM && !this.parent.testUserPermission(game.user, game.settings.get(PF1CONST.SYSTEM_ID, "healthPermission")))
      return;

    // TODO: Support multiple tokens?
    const scene = game.scenes.viewed;
    if (!scene) return;

    let token = this.parent.getDependentTokens({ scenes: [scene] })[0];
    if (!token) return;

    if (!game.user.isGM && !token.object.isVisible) token = null;

    const deltaLabels = {
      hp: {
        offset: {
          label: "PF1.ActiveFeedback.Deltas.Health",
          color: pf1.config.feedback.deltas.hp,
        },
        temp: {
          label: "PF1.ActiveFeedback.Deltas.TempHP",
          color: pf1.config.feedback.deltas.temp,
        },
        nonlethal: {
          label: "PF1.ActiveFeedback.Deltas.Nonlethal",
          color: pf1.config.feedback.deltas.nonlethal,
        },
      },
      wounds: {
        offset: {
          label: "PF1.ActiveFeedback.Deltas.Wounds",
          color: pf1.config.feedback.deltas.wounds,
        },
      },
      vigor: {
        offset: {
          label: "PF1.ActiveFeedback.Deltas.Vigor",
          color: pf1.config.feedback.deltas.vigor,
        },
        temp: {
          label: "PF1.ActiveFeedback.Deltas.TempVigor",
          color: pf1.config.feedback.deltas.temp,
        },
      },
      energyDrain: {
        label: "PF1.ActiveFeedback.Deltas.NegativeLevel",
        color: pf1.config.feedback.deltas.energyDrain,
      },
      ability: {
        damage: {
          label: "PF1.ActiveFeedback.Deltas.AbilityDamage",
          color: pf1.config.feedback.deltas.abilityScore,
        },
        drain: {
          label: "PF1.ActiveFeedback.Deltas.AbilityDrain",
          color: pf1.config.feedback.deltas.abilityScore,
        },
        userPenalty: {
          label: "PF1.ActiveFeedback.Deltas.AbilityPenalty",
          color: pf1.config.feedback.deltas.abilityScore,
        },
      },
    };

    const formatter = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format;

    for (const [key, diffs] of Object.entries(deltas)) {
      const labels = [];
      switch (key) {
        case "hp":
        case "wounds":
        case "vigor":
          for (const [hpKey, value] of Object.entries(diffs)) {
            const conf = deltaLabels[key][hpKey];
            if (conf) {
              const positive = value > 0;
              const color = positive ? conf.color.positive : conf.color.negative;
              labels.push({
                label: _loc(conf.label, { value: formatter(value) }),
                positive,
                color,
                value,
                key: `${key}.${hpKey}`,
              });
            }
            else console.debug("Unrecognized delta:", key, hpKey, value);
          }
          break;
        case "energyDrain": {
          const diff = diffs;
          const conf = deltaLabels.energyDrain;
          const positive = diff < 0;
          const color = positive ? conf.color.positive : conf.color.negative;
          labels.push({
            label: _loc(conf.label, { value: formatter(diff) }),
            positive,
            color,
            value: diff,
            key,
          });
          break;
        }
        default:
          if (key in pf1.config.abilities) {
            for (const [dmgKey, diff] of Object.entries(diffs)) {
              const ablName = pf1.config.abilities[key];
              const conf = deltaLabels.ability[dmgKey];
              if (ablName && conf) {
                const positive = diff < 0;
                const color = positive ? conf.color.positive : conf.color.negative;
                labels.push({
                  label: _loc(conf.label, { value: formatter(diff), ability: ablName }),
                  positive,
                  color,
                  value: diff,
                  key: `${key}.${dmgKey}`,
                });
              }
              else {
                console.debug("Unrecognized ability score delta:", key, dmgKey, diffs?.[dmgKey]);
              }
            }
          }
          else {
            console.warn("Unrecognized delta:", key, diffs);
          }
          break;
      }

      // Print the actual message.
      let t0 = 0;
      for (const options of labels) {
        const { positive, color } = options;

        // Roughly scale based on canvas resolution with some lower end clamping
        // TODO: Adjust size based on how "large" the change was
        const fontSize = Math.max(canvas.grid.size / 3, 24);

        const textData = {
          anchor: CONST.TEXT_ANCHOR_POINTS.CENTER,
          direction: positive ? CONST.TEXT_ANCHOR_POINTS.TOP : CONST.TEXT_ANCHOR_POINTS.BOTTOM,
          // duration: 2_000,
          fontSize,
          fill: color,
          stroke: 0x000000,
          strokeThickness: 2.5,
          jitter: 0.5,
        };

        if (pf1.utils.internal.callOldHook("pf1HealthDeltaRender", "pf1.token.text.configure", true, this.parent, options, textData) === false) continue;
        if (Hooks.call("pf1.token.text.configure", this.parent, options, textData) === false) continue;

        const t1 = performance.now();

        // Prevent scrolling text from overlapping too much
        const sinceLast = t1 - t0;
        if (sinceLast < 200) {
          await new Promise((resolve) => setTimeout(() => resolve(), Math.max(10, 200 - sinceLast)));
        }
        t0 = t1;

        console.debug("PF1 |", options.label, "|", this.parent.uuid);
        canvas.interface.createScrollingText(token.object.center, options.label, textData);
      }
    }
  }

  /* ----- Change System ----- */

  /** @inheritDoc */
  static getChangeTargetOptions(targets, options) {
    super.getChangeTargetOptions(targets, options);

    const { actor } = options;

    const _addSkillActionTargets = (skillId, skillName, result) => {
      const actions = pf1.registry.actions.skill.getSkill(skillId);
      for (const actionId in actions) {
        result[`skillAction.${skillId}.${actionId}`] = {
          label: `${skillName} — ${actions[actionId].name}`,
          category: "skillAction",
          valid: true,
        };
      }
    };

    // Skills
    if (actor) {
      for (const skill of actor.itemTypes.skill) {
        const id = skill.system.fullIdentifier;

        const label = skill.system.fullName;
        targets[`skill.${id}`] = { label, category: "skill", valid: true };
        _addSkillActionTargets(id, skill.system.fullName, targets);
      }
    }
    else {
      for (const [id, { fullName, subskills, extra }] of Object.entries(pf1.utils.packs.skills)) {
        if (!import.meta.env.DEV) {
          if (extra && options.extra !== true) continue;
        }
        targets[`skill.${id}`] = { label: fullName, category: "skill", valid: true, extra };
        _addSkillActionTargets(id, fullName, targets);
      }
    }

    // Spellcasting
    if (actor) {
      for (const profile of actor.itemTypes.spellcasting) {
        const { identifier: profileId } = profile.system;

        targets[`cl.profile.${profileId}`] = {
          label: `${_loc("PF1.CasterLevel.Label")} (${profile.name})`,
          category: "spell",
          valid: true,
          untyped: true,
        };
        targets[`concentration.profile.${profileId}`] = {
          label: `${_loc("PF1.Concentration.Label")} (${profile.name})`,
          category: "spell",
          valid: true,
          untyped: false,
        };
        targets[`asf.${profileId}`] = {
          label: `${_loc("PF1.ASF.Label")} (${profile.name})`,
          category: "spell",
          valid: true,
          untyped: true,
        };
        targets[`castingClassLevel.${profileId}`] = {
          label: `${_loc("PF1.Spellcasting.ClassLevel")} (${profile.name})`,
          category: "spell",
          valid: true,
          untyped: true,
        };
      }
    }

    // Spell school DCs and CLs
    for (const [schoolId, label] of Object.entries(pf1.config.spellSchools)) {
      const dcId = `dc.school.${schoolId}`;
      const clId = `cl.school.${schoolId}`;
      targets[dcId] = {
        label: `${_loc("PF1.DC.Abbr")} (${label})`,
        category: "spell",
        valid: true,
        untyped: true,
      };
      targets[clId] = {
        label: `${_loc("PF1.CasterLevel.Abbr")} (${label})`,
        category: "spell",
        valid: true,
        untyped: true,
      };
    }

    // Concentration actions
    for (const [key, label] of Object.entries(pf1.registry.actions.concentration.getLabels())) {
      targets[`concentration.action.${key}`] = {
        label: `${_loc("PF1.Concentration.Label")} — ${label}`,
        category: "spell",
        valid: true,
      };
    }

    return targets;
  }

  /** @inheritDoc */
  getChangeTargets(target, type, value) {
    const result = super.getChangeTargets(target, type, value);

    switch (target) {
      case "mhp":
        result.push("system.attributes.hp.max");
        break;
      case "wounds":
        result.push("system.attributes.wounds.max");
        break;
      case "woundThreshold":
        result.push("system.attributes.wounds.threshold");
        break;
      case "vigor":
        result.push("system.attributes.vigor.max");
        break;
      case "str":
      case "dex":
      case "con":
      case "int":
      case "wis":
      case "cha":
        if (["base", "untypedPerm"].includes(type)) {
          result.push(`system.abilities.${target}.base`);
        }
        result.push(`system.abilities.${target}.total`, `system.abilities.${target}.undrained`);
        break;
      case "~strDrain":
      case "~dexDrain":
      case "~conDrain":
      case "~intDrain":
      case "~wisDrain":
      case "~chaDrain": {
        // Ability drain
        const ablKey = target.slice(1, -5);
        result.push(`system.abilities.${ablKey}.base`, `system.abilities.${ablKey}.total`);
        break;
      }
      case "strPen":
      case "dexPen":
      case "conPen":
      case "intPen":
      case "wisPen":
      case "chaPen": {
        const ablKey = target.slice(0, -3);
        result.push(`system.abilities.${ablKey}.penalty`);
        break;
      }
      case "strMod":
      case "dexMod":
      case "conMod":
      case "intMod":
      case "wisMod":
      case "chaMod":
        result.push(`system.abilities.${target.slice(0, 3)}.mod`);
        break;
      case "allChecks":
        result.push(
          "system.abilities.str.checkMod",
          "system.abilities.dex.checkMod",
          "system.abilities.con.checkMod",
          "system.abilities.int.checkMod",
          "system.abilities.wis.checkMod",
          "system.abilities.cha.checkMod",
          ...(this.attributes.init.ability ? ["system.attributes.init.total"] : []),
        );
        break;
      case "strChecks":
        result.push(
          "system.abilities.str.checkMod",
          ...(this.attributes.init.ability === "str" ? ["system.attributes.init.total"] : []),
        );
        break;
      case "dexChecks":
        result.push(
          "system.abilities.dex.checkMod",
          ...(this.attributes.init.ability === "dex" ? ["system.attributes.init.total"] : []),
        );
        break;
      case "conChecks":
        result.push(
          "system.abilities.con.checkMod",
          ...(this.attributes.init.ability === "con" ? ["system.attributes.init.total"] : []),
        );
        break;
      case "intChecks":
        result.push(
          "system.abilities.int.checkMod",
          ...(this.attributes.init.ability === "int" ? ["system.attributes.init.total"] : []),
        );
        break;
      case "wisChecks":
        result.push(
          "system.abilities.wis.checkMod",
          ...(this.attributes.init.ability === "wis" ? ["system.attributes.init.total"] : []),
        );
        break;
      case "chaChecks":
        result.push(
          "system.abilities.cha.checkMod",
          ...(this.attributes.init.ability === "cha" ? ["system.attributes.init.total"] : []),
        );
        break;
      case "carryStr":
        result.push("system.carryCapacity.bonus.total");
        break;
      case "carryMult":
        result.push("system.carryCapacity.multiplier.total");
        break;
      case "ageCategory":
        result.push(
          "system.traits.ageCategory.value",
          "system.traits.ageCategory.mental",
          "system.traits.ageCategory.physical",
        );
        break;
      case "ageCategoryMental":
        result.push("system.traits.ageCategory.mental");
        break;
      case "ageCategoryPhysical":
        result.push("system.traits.ageCategory.physical");
        break;
      case "fort":
        result.push("system.attributes.savingThrows.fort.total");
        break;
      case "ref":
        result.push("system.attributes.savingThrows.ref.total");
        break;
      case "will":
        result.push("system.attributes.savingThrows.will.total");
        break;
      case "allSavingThrows":
        result.push(
          "system.attributes.savingThrows.fort.total",
          "system.attributes.savingThrows.ref.total",
          "system.attributes.savingThrows.will.total",
        );
        break;
      case "skills":
        for (const skl of this.parent.skills.values()) {
          result.push(`system.skills.${skl.system.path}.mod`);
        }
        break;
      case "unskills":
        for (const skl of this.parent.skills.values()) {
          if (skl.system.untrained) {
            result.push(`system.skills.${skl.system.path}.mod`);
          }
        }
        break;
      case "strSkills":
        for (const skl of this.parent.skills.values()) {
          if (skl.system.ability === "str") {
            result.push(`system.skills.${skl.system.path}.mod`);
          }
        }
        break;
      case "dexSkills":
        for (const skl of this.parent.skills.values()) {
          if (skl.system.ability === "dex") {
            result.push(`system.skills.${skl.system.path}.mod`);
          }
        }
        break;
      case "conSkills":
        for (const skl of this.parent.skills.values()) {
          if (skl.system.ability === "con") {
            result.push(`system.skills.${skl.system.path}.mod`);
          }
        }
        break;
      case "intSkills":
        for (const skl of this.parent.skills.values()) {
          if (skl.system.ability === "int") {
            result.push(`system.skills.${skl.system.path}.mod`);
          }
        }
        break;
      case "wisSkills":
        for (const skl of this.parent.skills.values()) {
          if (skl.system.ability === "wis") {
            result.push(`system.skills.${skl.system.path}.mod`);
          }
        }
        break;
      case "chaSkills":
        for (const skl of this.parent.skills.values()) {
          if (skl.system.ability === "cha") {
            result.push(`system.skills.${skl.system.path}.mod`);
          }
        }
        break;
      case "bonusFeats":
        result.push("system.details.feats.bonus");
        break;
      case "bonusSkillRanks":
        result.push("system.details.skills.bonus");
        break;
      case "asf":
        result.push("system.asf.base");
        for (const profileId in this.spells) {
          result.push(`system.spells.${profileId}.asf.total`);
        }
        break;
      case "cl":
        for (const profileId in this.spells) {
          result.push(`system.spells.${profileId}.cl.total`);
        }
        break;
      case "dc":
        result.push("system.magic.school.all.dc");
        break;
      case "concentration":
        for (const profileId in this.spells) {
          result.push(`system.spells.${profileId}.concentration.total`);
        }
        break;
      case "ac":
        result.push("system.attributes.ac.normal.total", "system.attributes.ac.touch.total", "system.ac.misc.total");

        switch (type) {
          case "dodge":
          case "haste": {
            result.push("system.attributes.cmd.total");
            const ffDenies = typeof this.parent?.getFlatFootedDeniesDex === "function"
              ? this.parent.getFlatFootedDeniesDex()
              : true;
            if (!ffDenies) {
              result.push("system.attributes.ac.flatFooted.total", "system.attributes.cmd.flatFootedTotal");
            }
            // RE-006: AC penalties also apply to flat-footed CMD (CRB p. 199)
            else if (value < 0) {
              result.push("system.attributes.cmd.flatFootedTotal");
            }
            break;
          }
          case "deflection":
          case "circumstance":
          case "insight":
          case "luck":
          case "morale":
          case "profane":
          case "sacred":
          case "penalty":
            result.push(
              "system.attributes.ac.flatFooted.total",
              "system.attributes.cmd.total",
              "system.attributes.cmd.flatFootedTotal",
            );
            break;
          case undefined:
            result.push(
              "system.attributes.ac.flatFooted.total",
              "system.attributes.cmd.total",
              "system.attributes.cmd.flatFootedTotal",
            );
            break;
          case "size":
            // PF1e CRB p. 199: CMD applies its own Special Size Modifier (+1 Large, +2 Huge, etc.), not AC size penalty
            result.push("system.attributes.ac.flatFooted.total");
            break;
          default:
            result.push("system.attributes.ac.flatFooted.total");
            // Other penalties also apply to CMD, but not bonuses (RE-006)
            if (value < 0) {
              result.push("system.attributes.cmd.total", "system.attributes.cmd.flatFootedTotal");
            }
            break;
        }
        break;
      case "aac":
        result.push("system.ac.normal.total");
        switch (type) {
          case "base":
            result.push("system.ac.normal.base");
            break;
          case "enh":
            result.push("system.ac.normal.enh");
            break;
          case undefined:
            result.push("system.ac.normal.base", "system.ac.normal.enh", "system.ac.normal.misc");
            break;
          default:
            result.push("system.ac.normal.misc");
            break;
        }
        break;
      case "sac":
        result.push("system.ac.shield.total");
        switch (type) {
          case "base":
            result.push("system.ac.shield.base");
            break;
          case "enh":
            result.push("system.ac.shield.enh");
            break;
          case undefined:
            result.push("system.ac.shield.base", "system.ac.shield.enh", "system.ac.shield.misc");
            break;
          default:
            result.push("system.ac.shield.misc");
            break;
        }
        break;
      case "nac":
        result.push("system.ac.natural.total");
        switch (type) {
          case "base":
            result.push("system.ac.natural.base");
            break;
          case "enh":
            result.push("system.ac.natural.enh");
            break;
          case undefined:
            result.push("system.ac.natural.base", "system.ac.natural.enh", "system.ac.natural.misc");
            break;
          default:
            result.push("system.ac.natural.misc");
            break;
        }
        break;
      case "tac":
        result.push("system.attributes.ac.touch.total");
        break;
      case "ffac":
        result.push("system.attributes.ac.flatFooted.total");
        break;
      case "ffcmd":
        result.push("system.attributes.cmd.flatFootedTotal");
        break;
      case "cmd":
        if (["dodge", "haste"].includes(type)) {
          result.push("system.attributes.cmd.total");
          const ffDenies = typeof this.parent?.getFlatFootedDeniesDex === "function"
            ? this.parent.getFlatFootedDeniesDex()
            : true;
          if (!ffDenies) {
            result.push("system.attributes.cmd.flatFootedTotal");
          }
          break;
        }
        result.push("system.attributes.cmd.total", "system.attributes.cmd.flatFootedTotal");
        break;
      case "acpA":
        result.push("system.attributes.acp.armorBonus");
        break;
      case "acpS":
        result.push("system.attributes.acp.shieldBonus");
        break;
      case "mDexA":
        result.push("system.attributes.mDex.armorBonus");
        break;
      case "mDexS":
        result.push("system.attributes.mDex.shieldBonus");
        break;
      case "senselv":
        result.push("system.traits.senses.lv.total");
        break;
      case "sensedv":
        result.push("system.traits.senses.dv.total");
        break;
      case "sensets":
        result.push("system.traits.senses.ts.total");
        break;
      case "sensebse":
        result.push("system.traits.senses.bse.total");
        break;
      case "sensebs":
        result.push("system.traits.senses.bs.total");
        break;
      case "sensels":
        result.push("system.traits.senses.ls.total");
        break;
      case "sensetr":
        result.push("system.traits.senses.tr.total");
        break;
      case "sensesc":
        result.push("system.traits.senses.sc.total");
        break;
      case "senseths":
        result.push("system.traits.senses.ths.total");
        break;
    }

    // Complex targets
    const [category, ...parts] = target.split(".");
    if (parts.length === 0) return result;

    switch (category) {
      case "dc":
        // Per school DC target
        // Format: dc.school.ID
        if (parts[0] === "school") {
          const schoolId = parts[1];
          if (schoolId) result.push(`system.magic.school.${schoolId}.dc`);
        }
        break;
      case "cl":
        // Per school CL target
        // Format: cl.school.ID
        if (parts[0] === "school") {
          const schoolId = parts[1];
          if (schoolId) result.push(`system.magic.school.${schoolId}.cl`);
        }
        // Per book caster level target
        // Format: cl.profile.ID
        else if (parts[0] === "profile") {
          const profileId = parts[1];
          if (profileId) result.push(`system.spells.${profileId}.cl.total`);
        }
        break;
      case "concentration":
        switch (parts[0]) {
          case "action": {
            // Concentration action for all spells
            const actionId = parts[1];
            if (actionId) result.push(`system.magic.concentration.${actionId}`);
            break;
          }
          case "profile": {
            // Per book concentration target
            // Format: concentration.profile.ID
            const profileId = parts[1];
            if (profileId) result.push(`system.spells.${profileId}.concentration.total`);
            break;
          }
        }
        break;
      case "asf": {
        // Per profile arcane spell failure target
        // Format: asf.ID
        const profileId = parts[0];
        if (profileId in this.spells) {
          result.push(`system.spells.${profileId}.asf.total`);
        }
        break;
      }
      case "castingClassLevel": {
        const profileId = parts[0];
        if (profileId in this.spells) {
          result.push(
            `system.spells.${profileId}.cl.class`,
            `system.spells.${profileId}.cl.total`,
          );
        }
        break;
      }
      // Specific skill
      // Format: skill.mainID[.subskillID]
      case "skill": {
        let [sklKey, subSkillId] = parts;

        if (subSkillId) {
          // TODO: Warn?
          if (sklKey[0] === "~") sklKey = sklKey.slice(1);

          result.push(`system.skills.${sklKey}.subSkills.${subSkillId}.mod`);
        }
        else {
          let includeSubskills = true;
          if (sklKey[0] === "~") {
            includeSubskills = false;
            sklKey = sklKey.slice(1);
          }

          result.push(`system.skills.${sklKey}.mod`);

          if (includeSubskills) {
            for (const skl of this.parent.skills) {
              if (skl.system.grouping === sklKey) {
                result.push(`system.skills.${skl.system.path}.mod`);
              }
            }
          }
        }
        break;
      }
      case "cmb": {
        const maneuverId = parts[0];
        if (maneuverId) result.push(`system.attributes.cmb.${maneuverId}`);
        break;
      }
      case "skillAction": {
        const actionId = parts.pop();
        const skillId = parts.join(".");
        result.push(`system.skills.${skillId}.actions.${actionId}`);
        break;
      }
      case "abilityAction": {
        const [abilityId, actionId] = parts;
        result.push(`system.abilities.${abilityId}.${actionId}`);
        break;
      }
    }

    return result;
  }

  /** @inheritDoc */
  get alignment() {
    return this.details.alignment;
  }

  /* ----- Roll Data ----- */

  /** @inheritDoc */
  getRollData(options = {}) {
    options.cache ??= true;
    options.refresh ??= false;

    const result = super.getRollData(options);

    // Return cached data, if applicable
    if (options.refresh === false) return result;

    // Alignment
    result.alignment = pf1.utils.Alignment.parse(this.parent.alignment);

    // Sync health values
    for (const hpKey of ["hp", "wounds", "vigor"]) {
      const hp = result.attributes[hpKey];
      hp.value = hp.max + hp.offset;
      /*
      // Supporting values
      const thp = hp.temp ?? 0;
      hp.effective = hp.value + thp;
      hp.ratio = hp.effective / (hp.max + thp);
      */
    }

    // Add more info for formulas
    result.armor = { type: 0, total: 0, ac: 0, enh: 0, metal: false };
    result.shield = { type: 0, total: 0, ac: 0, enh: 0, metal: false };

    // Determine equipped armor type
    const eqData = this.parent.equipment;
    this.#prepareArmorData(eqData.armor, result.armor);
    this.#prepareArmorData(eqData.shield, result.shield);

    // Set size index
    result.size = Math.clamp(result.traits.size.value, 0, pf1.utils.Size.max);

    // Set age category index
    // TODO: Move to model data prep
    const ageCategories = Object.keys(pf1.config.ageCategories);
    const maxAgeOffset = ageCategories.length - 1;
    const ageCategory = result.traits.ageCategory;
    result.ageCategory = {
      value: Math.clamp(ageCategory.value, 0, maxAgeOffset),
      physical: Math.clamp(ageCategory.physical, 0, maxAgeOffset),
      mental: Math.clamp(ageCategory.mental, 0, maxAgeOffset),
    };

    // Add spellcasting profile info
    for (const profile of Object.values(result.spells)) {
      profile.abilityMod = result.abilities[profile.ability]?.mod ?? 0;
    }

    result.range = this.traits?.reach?.total ?? { melee: NaN, reach: NaN };

    // Map HP ability
    const hpAbility = result.abilities[result.attributes.hpAbility];
    Object.defineProperty(result.attributes, "hpAbility", {
      get() {
        return hpAbility;
      },
    });

    // Add class info
    result.classes = foundry.utils.deepClone(this.parent.classes);
    const negLevels = result.attributes?.energyDrain ?? 0;
    if (negLevels > 0) {
      for (const cls of Object.values(result.classes)) {
        if (cls.isMythic) continue;
        cls.level = Math.max(0, cls.unlevel - negLevels);
      }
    }

    Object.defineProperty(result.attributes, "speed", {
      get() {
        foundry.utils.logCompatibilityWarning("@attributes.speed is deprecated in favor of @movement", {
          since: "PF1 v12",
          until: "PF1 v13",
          once: true,
        });

        return result.movement;
      },
    });

    return result;
  }

  /**
   * Prepare armor/shield data for roll data
   *
   * @internal
   * @param {object} equipment Equipment info
   * @param {string} equipment.id Item ID
   * @param {string} equipment.type Armor/Shield type
   * @param {object} armorData Armor data object
   */
  #prepareArmorData({ id, type } = {}, armorData) {
    armorData.type = type ?? 0;

    /** @type {pf1.documents.ItemPF<pf1.models.item.EquipmentModel>} */
    const item = this.parent.items.get(id);
    if (!item) return;

    armorData.ac = item.system.armor.value ?? 0;
    armorData.enh = item.system.getEnhancement?.().bonus ?? 0;
    armorData.total = armorData.ac + armorData.enh;
    armorData.metal = item.baseMaterial === "steel";

    if (!Number.isFinite(armorData.total)) armorData.total = 0;
  }

  static BASE_10_VALUES = new Set(
    /** @type {const} */([
      "system.attributes.ac.normal.total",
      "system.attributes.ac.touch.total",
      "system.attributes.ac.flatFooted.total",
      "system.attributes.cmd.total",
      "system.attributes.cmd.flatFootedTotal",
    ]),
  );

  /**
   * Retrieve source details regarding a change target.
   *
   * @example
   * ```js
   * actor.system.getSourceDetails("system.attributes.hp.max");
   * ```
   * @todo - Merge `sourceInfo` into the change system to reduce underlying system complexity
   * @category Advanced
   * @param {string} path - Change target path
   * @param sources
   */
  getSourceDetails(path, sources) {
    super.getSourceDetails(path, sources);

    const actor = this.parent;

    const baseLabel = _loc("PF1.ModifierType.base");

    // Add base values to certain bonuses
    if (this.constructor.BASE_10_VALUES.has(path)) {
      let value = 10;
      if (this._isLite) {
        const userInput = path.replace(/\.total$/, ".value");
        const userValue = foundry.utils.getProperty(actor, userInput);
        value = userValue ?? value;
      }
      sources.push(new pf1.components.SourceInfo(value, undefined, { name: baseLabel, type: "untyped", target: "ac", enabled: true, builtIn: true }));
    }

    const ablModRe = /^system\.abilities\.(?<key>\w+)\.mod$/.exec(path);
    if (ablModRe) {
      const { key } = ablModRe.groups;
      const abl = this.abilities[key];
      if (abl.damage > 0) {
        sources.push({
          name: _loc("PF1.AbilityScore.Damage"),
          value: -Math.floor(Math.abs(abl.damage) / 2),
        });
      }
      if (abl.userPenalty > 0) {
        sources.push({
          name: _loc("PF1.AbilityScore.Penalty"),
          value: -Math.floor(Math.abs(abl.userPenalty) / 2),
        });
      }
    }

    /** @type {(flagId: string, options?: Partial<import("@root/components/source-info.mjs").SourceInfoOptions>) => void} */
    const addChangeFlagSources = (flagId, options = {}) => {
      const flagLabel = _loc(pf1.config.changeFlags[flagId]);
      const flagItems = actor.items.filter((i) => i.isActive && i.system.changeFlags?.has(flagId));
      for (const item of flagItems) {
        sources.push(
          new pf1.components.SourceInfo(flagLabel, null, {
            name: item.name,
            itemId: item.id,
            ...options,
          }),
        );
      }
    };

    // Add wound threshold data
    /** @type {pf1.applications.settings.HealthConfigModel} */
    const hpConfig = game.settings.get(PF1CONST.SYSTEM_ID, "healthConfig");
    const actorHpConfig = hpConfig.getActorConfig(actor);

    if (actorHpConfig.rules.useWoundThresholds !== 0) {
      const wtData = this.parent.getWoundThresholdData({ healthConfig: actorHpConfig });
      if (wtData.valid) {
        const penalty = -wtData.penalty;
        for (const fk of pf1.config.woundThresholdChangeTargets) {
          const paths = this.getChangeTargets(fk, "untyped", penalty);
          if (paths.includes(path)) {
            sources.push({
              name: pf1.config.woundThresholdConditions[wtData.level],
              value: penalty,
              id: "woundThreshold",
            });
          }
        }
      }
    }

    const addMaxDex = () => {
      let encMaxDex = null;
      const overloadedLevel = pf1.config.encumbranceLevels.overloaded ?? 3;
      switch (this.attributes.encumbrance.level) {
        case pf1.config.encumbranceLevels.medium:
          encMaxDex = 3;
          break;
        case pf1.config.encumbranceLevels.heavy:
          encMaxDex = 1;
          break;
        case overloadedLevel:
          encMaxDex = 0;
          break;
      }

      if (encMaxDex !== null) {
        const encLabel = _loc("PF1.Encumbrance.Label");
        let maxDexLabel = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format(encMaxDex);
        maxDexLabel = `${_loc("PF1.MaxDex.Short")} ${maxDexLabel}`;
        sources.push(
          new pf1.components.SourceInfo(maxDexLabel, null, {
            name: encLabel,
            negative: true,
            raw: encMaxDex,
            builtIn: true,
          }),
        );
      }
    };

    switch (path) {
      case "system.movement.land.total":
      case "system.movement.climb.total":
      case "system.movement.swim.total":
      case "system.movement.burrow.total":
      case "system.movement.fly.total": {
        const encumbrance = this.attributes.encumbrance;
        if (encumbrance.slowed) {
          const name = _loc("PF1.ReducedMovementSpeed");
          if (encumbrance.mediumArmor)
            sources.push(new pf1.components.SourceInfo(_loc("PF1.Subtypes.Item.equipment.armor.Types.medium"), null, { builtIn: true, name }));
          if (encumbrance.mediumLoad)
            sources.push(new pf1.components.SourceInfo(_loc("PF1.Carry.Load.medium"), null, { builtIn: true, name }));
          if (encumbrance.heavyArmor)
            sources.push(new pf1.components.SourceInfo(_loc("PF1.Subtypes.Item.equipment.armor.Types.heavy"), null, { builtIn: true, name }));
          if (encumbrance.heavyLoad)
            sources.push(new pf1.components.SourceInfo(_loc("PF1.Carry.Load.heavy"), null, { builtIn: true, name }));
        }
        break;
      }
      case "attributes.bab.total":
        for (const cls of actor.itemTypes.class) {
          const bab = cls.system.babBase;
          if (bab > 0) {
            sources.push(new pf1.components.SourceInfo(pf1.utils.fractionalToString(bab), null, { name: cls.name }));
          }
        }
        break;
      case "system.attributes.ac.normal.total":
      case "system.attributes.ac.touch.total": {
        // Ability score
        // Notify about no Dex to AC (Master Spec v2.5 L1.2 Site #5)
        const flagId = "loseDexToAC";
        const effLoseDex = typeof actor.getEffectiveLoseDexToAC === "function"
          ? actor.getEffectiveLoseDexToAC()
          : actor.changeFlags.has(flagId);
        if (effLoseDex) {
          addChangeFlagSources(flagId, { negative: true, builtIn: true });
        }
        else {
          // TODO: Shift this to change system
          const type = path.split(".").at(-2);
          const key = this.attributes.ac[type].ability;
          if (key) {
            const mod = this.attributes.ac[type].abilityMod;
            sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
          }
        }

        addMaxDex();
        break;
      }
      case "system.attributes.ac.flatFooted.total": {
        const key = this.attributes.ac.normal.ability;
        const mod = this.attributes.ac.flatFooted.abilityMod;
        sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
        break;
      }
      case "system.attributes.cmd.total": {
        const key = this.attributes.cmd.dexAbility;
        if (key) {
          const mod = this.attributes.cmd.abilityMod;
          sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
        }
        break;
      }
      case "system.attributes.cmd.flatFootedTotal": {
        const key = this.attributes.cmd.dexAbility;
        const ffDenies = typeof actor.getFlatFootedDeniesDex === "function"
          ? actor.getFlatFootedDeniesDex()
          : true;
        const mod = ffDenies ? Math.min(0, this.attributes.cmd.abilityMod) : this.attributes.cmd.abilityMod;
        sources.push(new pf1.components.SourceInfo(mod, null, { name: pf1.config.abilities[key], builtIn: true }));
        break;
      }
      case "noAblScore.str":
      case "noAblScore.dex":
      case "noAblScore.con":
      case "noAblScore.int":
      case "noAblScore.wis":
      case "noAblScore.cha":
        if (actor.changeFlags.has(path)) addChangeFlagSources(path);
        break;
      case "system.traits.senses.ll.enabled":
      case "system.traits.senses.si":
      case "system.traits.senses.sid": {
        const flagId = {
          "system.traits.senses.ll.enabled": "lowLightVision",
          "system.traits.senses.si": "seeInvisibility",
          "system.traits.senses.sid": "seeInDarkness",
        }[path];
        if (actor.changeFlags.has(flagId)) addChangeFlagSources(flagId);
        break;
      }
      case "system.traits.eres":
      case "system.traits.dr": {
        /** @type {"eres" | "dr"} */
        const traitId = path.split(".").pop();
        /** @type {pf1.models.actor.abstract.BaseCharacterModel} */
        const entries = this.traits[traitId];

        const itemSources = {};
        for (const e of entries) {
          if (!e.item) continue;

          itemSources[e.item.id] ??= {
            name: e.item.name,
            itemId: e.item.id,
            values: [],
          };

          const value = pf1.utils.internal.parseAndFormatResistanceEntry(e, traitId);
          itemSources[e.item.id].values.push(value);
        }

        for (const src of Object.values(itemSources)) {
          sources.push(
            new pf1.components.SourceInfo(pf1.utils.i18n.join(src.values, "u"), null, {
              name: src.name,
              type: "untyped",
              itemId: src.itemId,
            }),
          );
        }
        break;
      }
      case "system.attributes.acp.total":
      case "system.attributes.acp.skill": {
        // Add encumbrance source details
        let encACPPenalty = null;
        const overloadedLevel = pf1.config.encumbranceLevels.overloaded ?? 3;
        switch (this.attributes.encumbrance.level) {
          case pf1.config.encumbranceLevels.medium:
            encACPPenalty = 3;
            break;
          case pf1.config.encumbranceLevels.heavy:
          case overloadedLevel:
            encACPPenalty = 6;
            break;
        }
        const encLabel = _loc("PF1.Encumbrance.Label");
        if (encACPPenalty !== null) {
          sources.push(new pf1.components.SourceInfo(encACPPenalty, null, { name: encLabel, negative: true }));
        }
        break;
      }
      case "system.attributes.acp.armorBonus": {
        const result = actor._getEquipmentEffects();
        const { item, value, broken } = result.acp.armor;

        if (value) {
          let label = item.name;
          if (broken) label += ` (${_loc("PF1.Broken")})`;

          sources.push(
            new pf1.components.SourceInfo(value, null, {
              name: label,
              negative: true,
              itemId: item.id,
              builtIn: true,
            }),
          );
        }
        break;
      }
      case "system.attributes.acp.armorBonus.skill": {
        const result = actor._getEquipmentEffects();
        const { item, skill, broken } = result.acp.armor;

        if (skill) {
          let label = item.name;
          if (broken) label += ` (${_loc("PF1.Broken")})`;

          sources.push(
            new pf1.components.SourceInfo(skill, null, {
              name: label,
              negative: true,
              itemId: item.id,
              builtIn: true,
            }),
          );
        }
        break;
      }
      case "system.attributes.acp.shieldBonus": {
        const result = actor._getEquipmentEffects();
        const { item, value, broken } = result.acp.shield;

        if (value) {
          let label = item.name;
          if (broken) label += ` (${_loc("PF1.Broken")})`;

          sources.push(
            new pf1.components.SourceInfo(value, null, {
              name: label,
              negative: true,
              itemId: item.id,
              builtIn: true,
            }),
          );
        }
        break;
      }
      case "system.attributes.acp.shieldBonus.skill": {
        const result = actor._getEquipmentEffects();
        const { item, skill, broken } = result.acp.shield;

        if (skill) {
          let label = item.name;
          if (broken) label += ` (${_loc("PF1.Broken")})`;

          sources.push(
            new pf1.components.SourceInfo(skill, null, {
              name: label,
              negative: true,
              itemId: item.id,
              builtIn: true,
            }),
          );
        }
        break;
      }
      case "system.attributes.maxDexBonus": {
        addMaxDex();

        const { armor, shield } = actor._getEquipmentEffects().maxDex;
        for (const entry of [armor, shield]) {
          if (Number.isFinite(entry.value)) {
            let maxDexLabel = new Intl.NumberFormat(undefined, { signDisplay: "always" }).format(entry.value);
            maxDexLabel = `${_loc("PF1.MaxDex.Short")} ${maxDexLabel}`;
            sources.push(
              new pf1.components.SourceInfo(maxDexLabel, null, {
                raw: entry.value,
                name: entry.item.name,
                builtIn: true,
                itemId: entry.item.id,
              }),
            );
          }
        }
        break;
      }
      case "system.traits.di":
      case "system.traits.dv":
      case "system.traits.ci":
      case "system.traits.armorProf":
      case "system.traits.weaponProf":
      case "system.traits.languages":
      case "system.traits.creatureType":
      case "system.traits.creatureSubtypes": {
        const traitId = path.split(".").pop();
        this._getTraitItemSourceDetails(traitId, sources);
        break;
      }
    }
  }

  /**
   * Get item sources for a trait
   *
   * @internal
   * @protected
   * @category Internal
   * @param {string} traitKey
   * @param {Array<pf1.components.SourceInfo>} sources
   */
  _getTraitItemSourceDetails(traitKey, sources) {
    if (!pf1.const.traitKeys.has(traitKey)) {
      throw new Error(`Invalid trait key: ${traitKey}`);
    }

    const actor = this.parent;
    const items = actor.items.filter((i) => i.isActive);

    let labels;

    for (const item of items) {
      const trait = item.system[traitKey];
      if (!trait) continue;

      labels ??= trait.labels;

      const additions = new Set();
      for (const traitId of trait.standard) {
        // Add localized source info if item's info does not have this proficiency already
        // TODO: Somehow make this be done on source info consumer side
        labels ??= trait.labels; // Lazy label generation/fetching
        additions.add(labels[traitId] || traitId);

        // Add raw proficiency key
        trait.standard.add(traitId);
      }

      // Add readable custom profs to sources and overall collection
      for (const name of trait.custom) {
        additions.add(name);
        trait.custom.add(name);
      }

      // Skip what follows if nothing was added
      if (additions.size === 0) continue;

      sources.push(
        new pf1.components.SourceInfo(pf1.utils.i18n.join([...additions]), null, {
          item,
        }),
      );
    }
  }

  /**
   * @experimental
   * @internal
   * @param {pf1.documents.ItemPF[]} items
   */
  async _onCreateDescendantItems(items) {
    // Apply race size to actor
    const race = items.find((d) => d.type === "race");
    if (race?.system.size) {
      if (this.traits.size?.base !== race.system.size) this.parent.update({ "system.traits.size": race.system.size });
    }
  }

  /**
   * Get currency
   *
   * @category Inventory Management
   * @param {object} [options] - Additional options
   * @param {"normal" | "all" | "alt" | "weightless"} [options.pool]
   * @param {boolean} [options.inLowestDenomination=true] - Return result in lowest denomination (default copper). If false, returns standard currency (default gold) instead.
   * @throws {Error} - On invalid pool
   * @returns {number} - Total currency in category.
   */
  getCurrency({ pool = "normal", inLowestDenomination = true } = {}) {
    const coins = pool === "normal" ? this.currency : (["weightless", "all"].includes(pool) ? this.altCurrency : null);
    if (!coins) throw new Error(`Invalid pool "${pool}"`);

    const cc = pf1.config.currency;

    let total = 0;
    for (let [unit, value] of Object.entries(coins)) {
      value = Math.max(0, value || 0);
      if (value === 0) continue;
      total += value * (cc.rate[unit] || 1);
    }

    if (pool === "all") {
      total += this.getCurrency({ pool: "normal" });
    }

    return inLowestDenomination ? total : total / cc.standardRate;
  }

  /**
   * @type {boolean}
   */
  get mindless() {
    return this.abilities.int?.value === null;
  }
}
