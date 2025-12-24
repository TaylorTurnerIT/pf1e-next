import { Registry, RegistryEntry } from "./base-registry.mjs";

const fields = foundry.data.fields;

/**
 * A single damage type entry in the {@link DamageTypes} registry.
 *
 * @group Damage Types
 */
export class DamageType extends RegistryEntry {
  /**
   * @hidden
   * @override
   */
  static defineSchema() {
    return {
      ...super.defineSchema(),
      abbr: new fields.StringField({ required: false, blank: false, nullable: true, initial: null }),
      icon: new fields.StringField({ required: false, initial: "" }),
      img: new fields.FilePathField({ categories: ["IMAGE"] }),
      category: new fields.StringField({
        required: true,
        blank: false,
        initial: "misc",
        choices: () => DamageTypes.CATEGORIES,
      }),
      isModifier: new fields.BooleanField({ required: false, initial: false }),
      color: new fields.StringField({ required: true, initial: "black" }),
      resist: new fields.BooleanField({ initial: true }),
      diceSoNice: new fields.SchemaField(
        {
          colorset: new fields.StringField({ required: false }),
          texture: new fields.StringField({ required: false }),
          material: new fields.StringField({ required: false }),
        },
        {
          initial: undefined,
          required: false,
        }
      ),
    };
  }

  get isEnergy() {
    return this.category === "energy";
  }

  get isPhysical() {
    return this.category === "physical";
  }

  get isUtility() {
    return this.category === "misc";
  }
}

/**
 * The singleton registry of damage types.
 *
 * At runtime this registry is accessible as `pf1.registry.damageTypes`.
 *
 * @group Damage Types
 * @see {@link Registry}
 * @see {@link DamageType}
 * @extends {Registry<DamageType>}
 */
export class DamageTypes extends Registry {
  /** @inheritdoc */
  static model = DamageType;

  /**
   * An array of allowed categories of damage types.
   */
  static CATEGORIES = /** @type {const} */ (["physical", "energy", "misc"]);

  /** @inheritdoc */
  static _defaultData = /** @type {const} */ ([
    {
      _id: "untyped",
      name: "PF1.DamageTypes.untyped.Label",
      icon: "pf-icon pf-uncertainty",
      resist: false,
      category: "misc",
    },
    {
      _id: "slashing",
      name: "PF1.DamageTypes.slashing.Label",
      abbr: "PF1.DamageTypes.slashing.Abbr",
      icon: "pf-icon pf-gladius",
      color: "yellow",
      category: "physical",
    },
    {
      _id: "piercing",
      name: "PF1.DamageTypes.piercing.Label",
      abbr: "PF1.DamageTypes.piercing.Abbr",
      icon: "pf-icon pf-spear-head",
      color: "blue",
      category: "physical",
    },
    {
      _id: "bludgeoning",
      name: "PF1.DamageTypes.bludgeoning.Label",
      abbr: "PF1.DamageTypes.bludgeoning.Abbr",
      icon: "pf-icon pf-gavel",
      color: "red",
      category: "physical",
    },
    {
      _id: "fire",
      name: "PF1.DamageTypes.fire.Label",
      abbr: "PF1.DamageTypes.fire.Abbr",
      icon: "pf-icon pf-small-fire",
      color: "orange",
      category: "energy",
      diceSoNice: {
        colorset: "fire",
        texture: "fire",
      },
    },
    {
      _id: "cold",
      name: "PF1.DamageTypes.cold.Label",
      abbr: "PF1.DamageTypes.cold.Abbr",
      icon: "pf-icon pf-frozen-orb",
      color: "aqua",
      category: "energy",
      diceSoNice: {
        colorset: "ice",
        texture: "ice",
      },
    },
    {
      _id: "electric",
      name: "PF1.DamageTypes.electricity.Label",
      abbr: "PF1.DamageTypes.electricity.Abbr",
      icon: "pf-icon pf-electric",
      color: "yellow",
      category: "energy",
      diceSoNice: {
        colorset: "lightning",
        texture: "ice",
      },
    },
    {
      _id: "acid",
      name: "PF1.DamageTypes.acid.Label",
      icon: "pf-icon pf-acid",
      color: "lime",
      category: "energy",
      diceSoNice: {
        colorset: "acid",
        texture: "marble",
      },
    },
    {
      _id: "sonic",
      name: "PF1.DamageTypes.sonic.Label",
      icon: "pf-icon pf-bugle-call",
      color: "#00aedb",
      category: "energy",
      diceSoNice: {
        colorset: "astralsea",
        texture: "astral",
      },
    },
    {
      _id: "force",
      name: "PF1.DamageTypes.force.Label",
      icon: "pf-icon pf-doubled",
      color: "#a200ff",
      category: "misc",
      diceSoNice: {
        colorset: "force",
        texture: "stars",
      },
    },
    {
      _id: "negative",
      name: "PF1.DamageTypes.negative.Label",
      icon: "pf-icon pf-death-skull",
      color: "#765898",
      category: "misc",
      diceSoNice: {
        colorset: "necrotic",
        texture: "skulls",
      },
    },
    {
      _id: "positive",
      name: "PF1.DamageTypes.positive.Label",
      icon: "pf-icon pf-sunbeams",
      color: "#f8ed62",
      category: "misc",
      diceSoNice: {
        colorset: "prism",
        texture: "stainedglass",
      },
    },
    {
      _id: "precision",
      name: "PF1.Precision",
      icon: "pf-icon pf-archery-target",
      isModifier: true,
    },
    {
      _id: "nonlethal",
      name: "PF1.Nonlethal",
      icon: "pf-icon pf-hand",
      isModifier: true,
    },
    {
      _id: "areaOfEffect",
      name: "PF1.DamageTypes.areaOfEffect.Label",
      icon: "pf-icon pf-gooey-impact",
      isModifier: true,
    },
  ]);
}

/**
 * {@inheritDoc DamageTypes}
 *
 * @group Damage Types
 * @type {DamageTypes}
 */
export let damageTypes;
