import { Registry, RegistryEntry } from "./base-registry.mjs";

const fields = foundry.data.fields;

/**
 * A single material type entry in the {@link Materials} registry.
 *
 * @group Materials
 */
export class Material extends RegistryEntry {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    return {
      ...super.defineSchema(),
      name: new fields.StringField({
        required: false,
        localize: true,
        initial: (data) => `PF1.Materials.Types.${data._id}`,
      }),
      shortName: new fields.StringField({ required: false, initial: undefined, blank: false, localize: true }),
      treatedAs: new fields.StringField({ required: false, initial: undefined, blank: false }),
      addon: new fields.BooleanField({ required: false, initial: false }),
      intrinsic: new fields.BooleanField({ required: false, initial: false }), // Always available, same as base materials
      primitive: new fields.BooleanField({ required: false, initial: false }),
      baseMaterial: new fields.SetField(new fields.StringField({ required: true }), { required: false, initial: [] }),
      hardness: new fields.NumberField({ required: false, initial: 10, integer: true, min: 0 }),
      hardnessMultiplier: new fields.NumberField({ required: false, initial: null, nullable: true, min: 0 }),
      healthPerInch: new fields.NumberField({ required: false, initial: null, integer: true, min: 0, nullable: true }),
      healthBonus: new fields.NumberField({ required: false, initial: 0, integer: true, min: 0 }),
      healthMultiplier: new fields.NumberField({ required: false, initial: 1, integer: false, positive: true }),
      masterwork: new fields.BooleanField({ required: false, initial: false, label: "Must be masterworked" }),
      allowed: new fields.SchemaField({
        lightBlade: new fields.BooleanField({ required: false, initial: true }),
        oneHandBlade: new fields.BooleanField({ required: false, initial: true }),
        twoHandBlade: new fields.BooleanField({ required: false, initial: true }),
        rangedWeapon: new fields.BooleanField({ required: false, initial: true }),
        buckler: new fields.BooleanField({ required: false, initial: true }),
        lightShield: new fields.BooleanField({ required: false, initial: true }),
        heavyShield: new fields.BooleanField({ required: false, initial: true }),
        towerShield: new fields.BooleanField({ required: false, initial: true }),
        lightArmor: new fields.BooleanField({ required: false, initial: true }),
        mediumArmor: new fields.BooleanField({ required: false, initial: true }),
        heavyArmor: new fields.BooleanField({ required: false, initial: true }),
      }),
      armor: new fields.SchemaField({
        acp: new fields.NumberField({ required: false, initial: 0, integer: true }),
        maxDex: new fields.NumberField({ required: false, initial: 0, integer: true }),
        asf: new fields.NumberField({ required: false, initial: 0, integer: true }),
      }),
      dr: new fields.BooleanField({ required: false, initial: false }),
      incompatible: new fields.SetField(new fields.StringField({ required: true }), {
        required: false,
        initial: [],
      }),
      price: new fields.SchemaField({
        masterwork: new fields.BooleanField({ required: false, initial: false, label: "Masterwork cost is included" }),
        multiplier: new fields.NumberField({ required: false, initial: 1, integer: false, positive: true }),
        perPound: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        ammunition: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        lightWeapon: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        oneHandWeapon: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        twoHandWeapon: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        rangedOneHandWeapon: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        rangedTwoHandWeapon: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        shield: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        lightArmor: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        mediumArmor: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        heavyArmor: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
        enhancement: new fields.SchemaField({
          // Bonus cost to apply enhancement. One time price increase on first enhancement.
          weapon: new fields.NumberField({ required: false, initial: 0, min: 0 }),
        }),
      }),
      shield: new fields.SchemaField({
        acp: new fields.NumberField({ required: false, initial: 0, integer: true }),
        maxDex: new fields.NumberField({ required: false, initial: 0, integer: true }),
        asf: new fields.NumberField({ required: false, initial: 0, integer: true }),
      }),
      weight: new fields.SchemaField({
        multiplier: new fields.NumberField({ required: false, initial: 1, integer: false, positive: true }),
        bonusPerPound: new fields.NumberField({ required: false, initial: 0, integer: false, positive: false }),
      }),
    };
  }

  /**
   * Is this a basic material that items without special materials are made of?
   *
   * @type {boolean}
   */
  get basic() {
    return this.baseMaterial.size === 0 && !this.addon;
  }

  /**
   * Check if a given material is okay to be added to our materials list
   *
   * @param {pf1.documents.ItemPF | pf1.models.components.Action} source - Whether we're checking weapons, equipment, or actions
   * @param {string} altBaseMaterial - An alternative base material to check against
   * @param {string} altNormalMaterial - An alternative normal material to check against
   * @returns {boolean} - Whether the material is allowed for the given item or action
   */
  isAllowed(source, altBaseMaterial = null, altNormalMaterial = null) {
    // Let's end this early if we can never be allowed
    if (this.basic) return false;

    const isAction = source instanceof pf1.models.components.Action;
    const item = isAction ? source.item : source;
    const baseMaterial = altBaseMaterial || item.baseMaterial;

    // Material requires base material but base material does not match
    if (this.baseMaterial.size > 0 && baseMaterial && !this.baseMaterial.has(baseMaterial)) {
      return false;
    }

    const normalMaterial = altNormalMaterial || source.normalMaterial;

    let result = false;

    // If source is an action, check that first
    if (isAction) {
      result
        = this.allowed.lightBlade || this.allowed.oneHandBlade || this.allowed.twoHandBlade || this.allowed.rangedWeapon;
    }
    else {
      // Check whether the material is allowed for the given item
      switch (item.type) {
        case "spell":
          result = true;
          break;
        case "weapon":
        case "attack": {
          const weaponCategory = item.type === "weapon" ? item.system.weaponSubtype : item.system.weapon?.type || "all";

          switch (weaponCategory) {
            case "light":
              result = this.allowed.lightBlade;
              break;
            case "1h":
              result = this.allowed.oneHandBlade;
              break;
            case "2h":
              result = this.allowed.twoHandBlade;
              break;
            case "ranged":
              result = this.allowed.rangedWeapon;
              break;
            case "all": // We're prepping an Attack and don't care (don't have the info anyways)
              result
                = this.allowed.lightBlade
                  || this.allowed.oneHandBlade
                  || this.allowed.twoHandBlade
                  || this.allowed.rangedWeapon; // Essentially, filter out any that are armor-only.
              break;
            default:
              // Shouldn't find this
              return false;
          }
          break;
        }
        case "equipment":
          if (item.system.subType === "shield" && item.system.equipmentSubtype === "other") {
            result = this.allowed.buckler;
          }
          else {
            result = this.allowed[item.system.equipmentSubtype];
          }
          break;
      }
    }

    if (result && this.addon) {
      // If we're an addon, we need to check if the addon is valid for the item
      return this.isValidAddon(normalMaterial) ?? false;
    }
    return result ?? false; // Finally made it through the gauntlet!
  }

  /**
   * Check if a given addon material is valid for the chosen material
   *
   * @param {Material | string} material - Material or material ID for which to test if this addon is valid.
   * @returns {boolean | null} - Null if the provided parameter is invalid, boolean otherwise.
   */
  isValidAddon(material) {
    // Convert item and material IDs to actual material
    if (typeof material === "string") material = pf1.registry.materials.get(material);

    if (!(material instanceof Material)) {
      if (this.intrinsic) return true;
      return null; // Material not found or is invalid data
    }

    if (this.addon === material.addon) return false; // Both are addons or both are not addons

    return !this.incompatible.has(material.id);
  }

  /**
   * Price
   *
   * @param {pf1.documents.ItemPF} item
   * @returns {object} - Applicable price info
   */
  getPrice(item) {
    const cat = this.getType(item);

    const flat = this.price[cat];
    const { perPound, multiplier } = this.price;

    const enhancement = this.price.enhancement[item.type];

    return {
      flat,
      perPound,
      multiplier,
      enhancement,
    };
  }

  /**
   * Material Target Type
   *
   * @param {pf1.documents.ItemPF} item
   * @returns {MaterialTarget | null} - Precise type or null if none match
   */
  getType(item) {
    switch (item.type) {
      case "ammo":
        return "ammunition";
      case "spell":
        return "spell";
      case "weapon":
      case "attack": {
        const weaponCategory = item.type === "weapon" ? item.system.weaponSubtype : item.system.weapon?.type;

        switch (weaponCategory) {
          case "light":
            return "lightBlade";
          case "1h":
            return "oneHandBlade";
          case "2h":
            return "twoHandBlade";
          case "ranged":
            return "rangedWeapon";
        }
        break;
      }
      case "equipment": {
        /** @type {pf1.models.item.EquipmentModel} */
        const system = item.system;
        if (system.subType === "shield") {
          if (system.equipmentSubtype === "other") return "buckler";
          return "shield";
        }
        else if (system.subType === "armor") {
          return system.equipmentSubtype;
        }
      }
    }

    return null;
  }
}

/**
 * The singleton registry of materials.
 *
 * At runtime this registry is accessible as `pf1.registry.materials`.
 *
 * @see {@link Registry}
 * @see {@link Material}
 * @group Materials
 * @extends {Registry<Material>}
 */
export class Materials extends Registry {
  /** @inheritdoc */
  static model = Material;

  /** @inheritDoc */
  static _defaultData = /** @type {const} */ ({
    cloth: {
      hardness: 0,
      healthPerInch: 2,
      healthMultiplier: 0.07,
    },
    leather: {
      hardness: 2,
      healthPerInch: 5,
      healthMultiplier: 0.17,
    },
    adamantine: {
      baseMaterial: ["steel"],
      hardness: 20,
      healthPerInch: 40,
      dr: true,
      masterwork: true,
      masterworkIncluded: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      healthMultiplier: 1.34,
      price: {
        ammunition: 60,
        lightWeapon: 3_000,
        oneHandWeapon: 3_000,
        twoHandWeapon: 3_000,
        rangedOneHandWeapon: 3_000,
        rangedTwoHandWeapon: 3_000,
        lightArmor: 5_000,
        mediumArmor: 10_000,
        heavyArmor: 15_000,
      },
    },
    alchemicalSilver: {
      shortName: "PF1.Materials.Types.silver",
      baseMaterial: ["steel"],
      hardness: 8,
      healthPerInch: 10,
      incompatible: ["adamantine", "coldIron", "mithral", "nexavaranSteel", "silversheen", "sunsilver"],
      dr: true,
      addon: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      healthMultiplier: 0.34,
      price: {
        ammunition: 2,
        lightWeapon: 20,
        oneHandWeapon: 90,
        twoHandWeapon: 180,
        rangedOneHandWeapon: 90,
        rangedTwoHandWeapon: 180,
      },
    },
    angelSkin: {
      baseMaterial: ["leather"],
      hardness: 5,
      healthPerInch: 5,
      masterwork: true,
      masterworkIncluded: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        heavyArmor: false,
      },
      healthMultiplier: 0.17,
      price: {
        lightArmor: 1_000,
        mediumArmor: 2_000,
      },
    },
    aszite: {
      addon: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        lightArmor: 750,
        mediumArmor: 750,
        heavyArmor: 1_000,
      },
      weight: {
        multiplier: 1.1,
      },
    },
    blackwood: {
      baseMaterial: ["wood"],
      hardness: 7,
      healthPerInch: 10,
      masterwork: true,
      shield: {
        acp: -2,
      },
      price: {
        perPound: 20,
      },
      weight: {
        multiplier: 0.5,
      },
    },
    blightburn: {
      baseMaterial: ["glass", "steel", "wood", "stone"], // BUG: Does not actually state base material
      // Paizo offers no stats
      // Source: Heroes of the Darklands
    },
    blightQuartz: {
      addon: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        ammunition: 200,
        lightWeapon: 2_500,
        oneHandWeapon: 2_500,
        twoHandWeapon: 2_500,
        rangedOneHandWeapon: 2_500,
        rangedTwoHandWeapon: 2_500,
      },
    },
    bloodCrystal: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 10,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      healthMultiplier: 0.5,
      price: {
        ammunition: 30,
        lightWeapon: 1_500,
        oneHandWeapon: 1_500,
        twoHandWeapon: 1_500,
        rangedOneHandWeapon: 1_500,
        rangedTwoHandWeapon: 1_500,
      },
    },
    caphorite: {
      baseMaterial: ["steel"],
      // No official hardness stat
      // No official hp per inch stat
      // Only allowed to be used for ammunition so these stats are not necessary
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        ammunition: 10,
      },
    },
    coldIron: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 30,
      dr: true,
      price: {
        multiplier: 2,
        enhancement: {
          weapon: 2_000,
        },
      },
    },
    cryptstone: {
      baseMaterial: ["stone", "steel", "wood"],
      hardness: 10,
      healthPerInch: 30,
      masterwork: true,
      masterworkIncluded: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        ammunition: 10,
        lightWeapon: 500,
        oneHandWeapon: 500,
        twoHandWeapon: 500,
        rangedOneHandWeapon: 500,
        rangedTwoHandWeapon: 500,
      },
    },
    darkleafCloth: {
      baseMaterial: ["leather", "cloth"],
      hardness: 10,
      healthPerInch: 20,
      masterwork: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        heavyArmor: false,
      },
      armor: {
        acp: -3,
        maxDex: 2,
        asf: -10,
      },
      healthMultiplier: 4,
      price: {
        masterwork: true,
        lightArmor: 750,
        mediumArmor: 1_500,
      },
      weight: {
        multiplier: 0.5,
      },
    },
    darkwood: {
      baseMaterial: ["wood"],
      hardness: 5,
      healthPerInch: 10,
      masterwork: true,
      shield: {
        acp: -2,
      },
      price: {
        perPound: 10,
      },
      weight: {
        multiplier: 0.5,
      },
    },
    dragonhide: {
      baseMaterial: ["leather"],
      hardness: 10,
      healthPerInch: 10, // Typically ½ and 1 inch thick
      masterwork: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        towerShield: false,
      },
      price: {
        multiplier: 2,
      },
    },
    druchite: {
      addon: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      healthMultiplier: 1.34,
      price: {
        ammunition: 12,
        lightWeapon: 1_200,
        oneHandWeapon: 1_200,
        twoHandWeapon: 1_200,
        rangedOneHandWeapon: 1_200,
        rangedTwoHandWeapon: 1_200,
        lightArmor: 1_000,
        mediumArmor: 1_500,
        heavyArmor: 2_000,
      },
    },
    eelHide: {
      baseMaterial: ["leather"],
      hardness: 2,
      healthPerInch: 5,
      masterwork: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        heavyArmor: false,
      },
      armor: {
        acp: -1,
        maxDex: 1,
      },
      price: {
        masterwork: true,
        lightArmor: 1_200,
        mediumArmor: 1_800,
      },
    },
    elysianBronze: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 30,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        ammunition: 20,
        lightWeapon: 1_000,
        oneHandWeapon: 1_000,
        twoHandWeapon: 1_000,
        rangedOneHandWeapon: 1_000,
        rangedTwoHandWeapon: 1_000,
        lightArmor: 1_000,
        mediumArmor: 2_000,
        heavyArmor: 3_000,
      },
    },
    fireForgedSteel: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 30,
      masterwork: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        masterwork: true,
        ammunition: 15,
        lightWeapon: 600,
        oneHandWeapon: 600,
        twoHandWeapon: 600,
        rangedOneHandWeapon: 600,
        rangedTwoHandWeapon: 600,
        lightArmor: 1_000,
        mediumArmor: 2_500,
        heavyArmor: 3_000,
      },
    },
    frostForgedSteel: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 30,
      masterwork: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        masterwork: true,
        ammunition: 15,
        lightWeapon: 600,
        oneHandWeapon: 600,
        twoHandWeapon: 600,
        rangedOneHandWeapon: 600,
        rangedTwoHandWeapon: 600,
        lightArmor: 1_000,
        mediumArmor: 2_500,
        heavyArmor: 3_000,
      },
    },
    glaucite: {
      baseMaterial: ["steel"],
      hardness: 15,
      healthPerInch: 30,
      allowed: {
        buckler: false,
      },
      price: {
        multiplier: 3,
      },
      weight: {
        multiplier: 1.5,
      },
    },
    greenwood: {
      baseMaterial: ["wood"],
      hardness: 5,
      healthPerInch: 10,
      masterwork: true,
      price: {
        perPound: 50,
        ammunition: 6,
        lightWeapon: 300,
        oneHandWeapon: 300,
        twoHandWeapon: 300,
        rangedOneHandWeapon: 300,
        rangedTwoHandWeapon: 300,
        shield: 150,
        lightArmor: 150,
        mediumArmor: 150,
        heavyArmor: 150,
      },
    },
    griffonMane: {
      baseMaterial: ["cloth"],
      hardness: 1,
      healthPerInch: 4,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      healthMultiplier: 2,
      price: {
        perPound: 50,
        lightArmor: 200,
      },
    },
    heatstonePlating: {
      addon: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        heavyArmor: false,
      },
      price: {
        lightArmor: 800,
        mediumArmor: 1_000,
      },
      weight: {
        bonusPerPound: 0.2,
      },
    },
    horacalcum: {
      baseMaterial: ["steel"],
      hardness: 15,
      healthPerInch: 30,
      masterwork: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      healthMultiplier: 1.25, // Horacalcum actually has additional multiplier over health per inch
      price: {
        masterwork: true,
        ammunition: 120,
        lightWeapon: 6_000,
        oneHandWeapon: 6_000,
        twoHandWeapon: 6_000,
        rangedOneHandWeapon: 6_000,
        rangedTwoHandWeapon: 6_000,
        lightArmor: 10_000,
        mediumArmor: 30_000,
        heavyArmor: 60_000,
      },
    },
    inubrix: {
      baseMaterial: ["steel"],
      hardness: 5,
      healthPerInch: 10,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      healthMultiplier: 0.34,
      price: {
        ammunition: 100,
        lightWeapon: 5_000,
        oneHandWeapon: 5_000,
        twoHandWeapon: 5_000,
        rangedOneHandWeapon: 5_000,
        rangedTwoHandWeapon: 5_000,
      },
    },
    /* This is added for completeness' sake, but it's not an applicable material outside of constructs.
    "irespanBasalt": {
      baseMaterial: ["stone"],
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      hardness: 10,
      price: {
        perPound: 0.5,
      },
    },
    */
    lazurite: {
      addon: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        lightArmor: 1_500,
        mediumArmor: 2_500,
        heavyArmor: 3_500,
      },
    },
    liquidGlass: {
      baseMaterial: ["glass", "steel", "wood", "stone"], // BUG: Does not actually state base material
      hardness: 10,
      healthPerInch: 10,
      healthMultiplier: 0.34,
      price: {
        perPound: 250,
        ammunition: 16,
        lightWeapon: 800,
        oneHandWeapon: 800,
        twoHandWeapon: 800,
        rangedOneHandWeapon: 800,
        rangedTwoHandWeapon: 800,
      },
    },
    livingSteel: {
      baseMaterial: ["steel"],
      hardness: 15,
      healthPerInch: 35,
      healthMultiplier: 1.16,
      price: {
        perPound: 250,
        ammunition: 10,
        lightWeapon: 500,
        oneHandWeapon: 500,
        twoHandWeapon: 500,
        rangedOneHandWeapon: 500,
        rangedTwoHandWeapon: 500,
        shield: 100,
        lightArmor: 500,
        mediumArmor: 1_000,
        heavyArmor: 1_500,
      },
    },
    mithral: {
      baseMaterial: ["steel"],
      treatedAs: "alchemicalSilver",
      hardness: 15,
      healthPerInch: 30,
      masterwork: true,
      armor: {
        acp: 3,
        maxDex: 2,
        asf: -10,
      },
      shield: {
        acp: 3,
        maxDex: 2,
        asf: -10,
      },
      price: {
        masterwork: true,
        perPound: 500, // Non-armor/shield only
        shield: 1_000,
        lightArmor: 1_000,
        mediumArmor: 4_000,
        heavyArmor: 9_000,
      },
      weight: {
        multiplier: 0.5,
      },
    },
    nexavaranSteel: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 30,
      dr: true,
      treatedAs: "coldIron",
      price: {
        multiplier: 1.5,
        enhancement: {
          weapon: 3_000,
        },
      },
    },
    noqual: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 30,
      armor: {
        acp: -3,
        maxDex: 2,
        asf: 20,
      },
      shield: {
        acp: -3,
        maxDex: 2,
        asf: 20,
      },
      price: {
        ammunition: 10,
        lightWeapon: 500,
        oneHandWeapon: 500,
        twoHandWeapon: 500,
        rangedOneHandWeapon: 500,
        rangedTwoHandWeapon: 500,
        shield: 2_000,
        lightArmor: 4_000,
        mediumArmor: 8_000,
        heavyArmor: 12_000,
      },
      weight: {
        multiplier: 0.5,
      },
    },
    paueliel: {
      baseMaterial: ["wood"],
      hardness: 7,
      healthPerInch: 10,
      masterwork: true,
      shield: {
        acp: -2,
      },
      price: {
        perPound: 15,
      },
      weight: {
        multiplier: 0.5,
      },
    },
    pyreSteel: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 15,
      allowed: {
        buckler: false,
      },
      healthMultiplier: 0.5,
      price: {
        multiplier: 2,
      },
    },
    siccatite: {
      baseMaterial: ["steel"],
      hardness: 10, // Not officially statted
      healthPerInch: 30, // Not officially statted
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        ammunition: 20,
        lightWeapon: 1_000,
        oneHandWeapon: 1_000,
        twoHandWeapon: 1_000,
        rangedOneHandWeapon: 1_000,
        rangedTwoHandWeapon: 1_000,
        lightArmor: 6_000,
        mediumArmor: 6_000,
        heavyArmor: 6_000,
      },
    },
    silversheen: {
      baseMaterial: ["steel"],
      treatedAs: "alchemicalSilver",
      hardness: 10, // Not officially statted
      healthPerInch: 30, // Not officially statted
      masterwork: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        masterwork: true,
        ammunition: 15,
        lightWeapon: 750,
        oneHandWeapon: 750,
        twoHandWeapon: 750,
        rangedOneHandWeapon: 750,
        rangedTwoHandWeapon: 750,
      },
    },
    singingSteel: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 20,
      masterwork: true,
      armor: {
        acp: -1,
        maxDex: 1,
        asf: -5,
      },
      shield: {
        acp: -1,
        maxDex: 1,
        asf: -5,
      },
      healthMultiplier: 0.67,
      price: {
        masterwork: true,
        perPound: 600,
        ammunition: 120,
        lightWeapon: 6_000,
        oneHandWeapon: 6_000,
        twoHandWeapon: 6_000,
        rangedOneHandWeapon: 6_000,
        rangedTwoHandWeapon: 6_000,
        shield: 7_000,
        lightArmor: 750,
        mediumArmor: 9_000,
        heavyArmor: 12_000,
      },
    },
    spireSteel: {
      baseMaterial: ["steel"],
      hardness: 10,
      healthPerInch: 30,
      masterwork: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        masterwork: true,
        ammunition: 10,
        lightWeapon: 2_000,
        oneHandWeapon: 2_000,
        twoHandWeapon: 2_000,
        rangedOneHandWeapon: 2_000,
        rangedTwoHandWeapon: 2_000,
        lightArmor: 1_000,
        mediumArmor: 2_000,
        heavyArmor: 3_000,
      },
    },
    steel: {
      hardness: 10,
      healthPerInch: 30,
    },
    sunsilk: {
      addon: true,
      allowed: {
        lightBlade: false,
        oneHandBlade: false,
        twoHandBlade: false,
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
      },
      price: {
        lightArmor: 6_000,
        mediumArmor: 6_000,
        heavyArmor: 6_000,
      },
    },
    sunsilver: {
      baseMaterial: ["steel"],
      treatedAs: "alchemicalSilver",
      hardness: 8,
      healthPerInch: 10,
      masterwork: true,
      healthMultiplier: 0.34,
      price: {
        perPound: 25,
      },
    },
    throneglass: {
      baseMaterial: ["glass", "steel", "wood", "stone"], // BUG: Does not actually state base material
      hardness: 10, // "as durable as steel"
      healthPerInch: 30, // "as durable as steel"
      allowed: {
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        lightWeapon: 13_000,
        oneHandWeapon: 13_000,
        twoHandWeapon: 13_000,
      },
    },
    viridium: {
      baseMaterial: ["steel"],
      hardness: 5,
      healthPerInch: 30, // Not officially statted
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        ammunition: 20,
        lightWeapon: 200,
        oneHandWeapon: 200,
        twoHandWeapon: 200,
        rangedOneHandWeapon: 200,
        rangedTwoHandWeapon: 200,
      },
    },
    voidglass: {
      baseMaterial: ["glass", "steel"],
      hardness: 10,
      healthPerInch: 30,
      price: {
        lightWeapon: 1_000,
        oneHandWeapon: 1_000,
        twoHandWeapon: 1_000,
        rangedOneHandWeapon: 1_000,
        rangedTwoHandWeapon: 1_000,
        shield: 3_000,
        lightArmor: 1_000,
        mediumArmor: 2_000,
        heavyArmor: 4_500,
      },
    },
    whipwood: {
      baseMaterial: ["wood"],
      hardness: 5,
      healthPerInch: 10,
      healthBonus: 5, // Grants flat +5 hp bonus to item regardless of anything else
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        lightWeapon: 500,
        oneHandWeapon: 500,
        twoHandWeapon: 500,
        rangedOneHandWeapon: 500,
        rangedTwoHandWeapon: 500,
      },
    },
    wyroot: {
      baseMaterial: ["wood"],
      hardness: 5,
      healthPerInch: 10,
      allowed: {
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
    },
    bone: {
      primitive: true,
      hardness: 5, // Actually half of whatever the base material is for weapons, 5 is true for armor
      healthPerInch: null, // Same as base material
    },
    bronze: {
      primitive: true,
      hardness: 9,
      healthPerInch: 30, // Not officially statted, but speaks of steel
      allowed: {
        buckler: false,
      },
    },
    glass: {
      primitive: true,
      hardnessMultiplier: 0.5,
      allowed: {
        buckler: false,
      },
    },
    gold: {
      primitive: true,
      hardnessMultiplier: 0.5,
      allowed: {
        buckler: false,
      },
      price: {
        multiplier: 10,
      },
      weight: {
        multiplier: 1.5,
      },
    },
    obsidian: {
      primitive: true,
      hardnessMultiplier: 0.5,
      allowed: {
        rangedWeapon: false,
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      price: {
        multiplier: 0.5,
      },
      weight: {
        multiplier: 0.75,
      },
    },
    stone: {
      primitive: true,
      hardnessMultiplier: 0.5,
      allowed: {
        buckler: false,
      },
      price: {
        multiplier: 0.25,
      },
      weight: {
        multiplier: 0.75,
      },
    },
    wood: {
      hardness: 5,
      healthPerInch: 10,
      dr: true,
    },
    magic: {
      addon: true,
      intrinsic: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      dr: true,
    },
    epic: {
      addon: true,
      intrinsic: true,
      allowed: {
        buckler: false,
        lightShield: false,
        heavyShield: false,
        towerShield: false,
        lightArmor: false,
        mediumArmor: false,
        heavyArmor: false,
      },
      dr: true,
    },
  });
}

/**
 * {@inheritDoc Materials}
 *
 * @group Materials
 * @type {Materials}
 */
export let materials;
