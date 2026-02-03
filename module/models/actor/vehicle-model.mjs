import { BaseActorModel } from "./base-actor-model.mjs";
import { getSourceInfo, applyChanges } from "@actor/utils/apply-changes.mjs";

/**
 * Vehicle actor data model
 */
export class VehicleModel extends BaseActorModel {
  /**
   * @override
   * @hidden
   */
  static defineSchema() {
    const fields = foundry.data.fields;

    return {
      attributes: new fields.SchemaField({
        ac: new fields.SchemaField({
          normal: new fields.SchemaField({
            bonus: new fields.NumberField({
              initial: 0,
              nullable: false,
            }),
          }),
          touch: new fields.SchemaField({
            bonus: new fields.NumberField({
              initial: 0,
              nullable: false,
            }),
          }),
          stopped: new fields.SchemaField({
            bonus: new fields.NumberField({
              initial: 0,
              nullable: false,
            }),
          }),
        }),
        hardness: new fields.SchemaField({
          base: new fields.NumberField({
            initial: 0,
            nullable: false,
            integer: true,
          }),
          bonus: new fields.NumberField({
            initial: 0,
            nullable: false,
          }),
        }),
        hp: new fields.SchemaField({
          bonus: new fields.NumberField({
            initial: 0,
            nullable: false,
            integer: true,
          }),
          offset: new fields.NumberField({
            initial: 0,
            nullable: false,
            integer: true,
          }),
        }),
        init: new fields.SchemaField({
          value: new fields.NumberField({
            initial: 0,
            nullable: false,
            integer: true,
          }),
        }),
        savingThrows: new fields.SchemaField({
          save: new fields.SchemaField({
            base: new fields.NumberField({
              initial: 0,
              nullable: false,
              integer: true,
            }),
          }),
        }),
      }),
      crew: new fields.SchemaField({
        value: new fields.NumberField({
          initial: 0,
          integer: true,
          min: 0,
          nullable: false,
        }),
        max: new fields.NumberField({
          initial: 1,
          integer: true,
          min: 1,
          nullable: false,
        }),
        passengers: new fields.NumberField({
          initial: 0,
          integer: true,
          min: 0,
          nullable: false,
        }),
      }),
      currency: new fields.SchemaField({
        pp: new fields.NumberField({
          initial: 0,
          min: 0,
          nullable: false,
          integer: true,
        }),
        gp: new fields.NumberField({
          initial: 0,
          min: 0,
          nullable: false,
          integer: true,
        }),
        sp: new fields.NumberField({
          initial: 0,
          min: 0,
          nullable: false,
          integer: true,
        }),
        cp: new fields.NumberField({
          initial: 0,
          min: 0,
          nullable: false,
          integer: true,
        }),
      }),
      material: new fields.SchemaField({
        base: new fields.StringField({}),
        magicallyHardened: new fields.BooleanField({
          initial: false,
        }),
      }),
      squares: new fields.NumberField({
        initial: 2,
        integer: true,
        min: 2,
        nullable: false,
      }),
      traits: new fields.SchemaField({
        size: new fields.StringField({
          required: true,
          initial: "lg",
          choices: () => pf1.config.actorSizes,
        }),
        type: new fields.StringField({
          required: true,
          initial: "land",
          choices: () => pf1.config.vehicles.type,
        }),
      }),
      details: new fields.SchemaField({
        acceleration: new fields.NumberField({
          initial: 0,
          min: 0,
          integer: true,
          nullable: false,
        }),
        cost: new fields.NumberField({
          initial: 0,
          min: 0,
          nullable: false,
        }),
        currentSpeed: new fields.NumberField({
          initial: 0,
          min: 0,
          integer: true,
          nullable: false,
        }),
        decks: new fields.NumberField({
          initial: 0,
          min: 0,
          integer: true,
          nullable: false,
        }),
        description: new fields.HTMLField({}),
        drivingCheck: new fields.StringField({}),
        drivingDevice: new fields.StringField({}),
        drivingSpace: new fields.StringField({}),
        forwardFacing: new fields.StringField({}),
        maxSpeed: new fields.NumberField({
          initial: 0,
          min: 0,
          integer: true,
          nullable: false,
        }),
        propulsion: new fields.StringField({}),
        notes: new fields.HTMLField(),
      }),
      driver: new fields.SchemaField({
        skill: new fields.StringField(),
        uuid: new fields.StringField(),
      }),
    };
  }

  /**
   * @hidden
   * @override
   */
  static migrateData(source) {
    if (!source.details) return;

    // Migrate Hardness
    if (typeof source.details.hardness === "number") {
      source.attributes.hardness ??= {
        base: source.details.hardness,
        bonus: 0,
      };

      delete source.details.hardness;
    }

    // Migrate Crew
    if (Number.isInteger(source.details.crew)) {
      source.details.crew = {
        value: source.details.crew,
        max: source.details.crew,
        passengers: 0,
      };
    }

    // Migrate Notes
    if (typeof source.details?.notes?.value === "string") {
      source.details.notes = source.details.notes.value;
    }

    return super.migrateData(source);
  }

  /**
   * Called by  {@link ActorBasePF.getDefenses}
   */
  getDefenses() {
    return {
      h: this.attributes.hardness.total || 0,
    };
  }

  /** @inheritDoc */

  getMovement(type) {
    // TODO: Adhere to type

    return {
      speed: this.details?.currentSpeed ?? 0,
      run: false,
      step: false,
    };
  }

  // DATA PREPARATION

  prepareBaseData() {
    super.prepareBaseData();

    super.prepareBaseData();

    this.attributes ??= {};
    this.attributes.cmb = {};
    for (const maneuver of pf1.registry.actions.maneuver.keys()) {
      this.attributes.cmb[maneuver] = 0;
    }

    this.traits.size ??= "med";

    // Prepare size data
    this.traits ??= {};
    const baseSize = this.traits.size;
    const sizeValue = pf1.utils.Size.getIndex(baseSize);
    this.traits.size = {
      base: baseSize,
      value: sizeValue,
    };

    const sizeMod = pf1.config.sizeMods[this.traits.size.base];
    const sizeModSpecial = Object.values(pf1.config.sizeSpecialMods)[this.traits.size.value] ?? 0;

    // Add base initiative
    this.attributes.init.total = this.attributes.init.value;

    // Handle AC
    for (const [key, value] of Object.entries(this.attributes.ac)) {
      value.base = 10;
      this.attributes.ac[key].total = value.bonus + value.base + sizeMod;
      getSourceInfo(this.parent.sourceInfo, `system.attributes.ac.${key}.total`).positive.push(
        new pf1.components.SourceInfo(sizeMod, null, { name: game.i18n.localize("PF1.Size"), type: "size" }),
        new pf1.components.SourceInfo(value.bonus, null, { name: game.i18n.localize("PF1.Modifications") })
      );

      if (key === "stopped") {
        this.attributes.ac[key].total -= 7;
        getSourceInfo(this.parent.sourceInfo, "system.attributes.ac.stopped.total").positive.push(
          new pf1.components.SourceInfo(-5, null, { name: game.i18n.localize("PF1.AbilityDex") }),
          new pf1.components.SourceInfo(-2, null, { name: game.i18n.localize("PF1.Vehicles.ACStoppedMotion") })
        );
      }
    }

    // Handle CMD
    this.attributes.cmd = { base: 10 };
    const cmd = this.attributes.cmd;
    cmd.total = cmd.base + sizeModSpecial;
    getSourceInfo(this.parent.sourceInfo, "system.attributes.cmd.total").positive.push(
      new pf1.components.SourceInfo(sizeModSpecial, null, { name: game.i18n.localize("PF1.Size"), type: "size" })
    );
    cmd.stoppedTotal = cmd.total - 7;
    getSourceInfo(this.parent.sourceInfo, "system.attributes.cmd.stoppedTotal").positive.push(
      new pf1.components.SourceInfo(sizeModSpecial, null, { name: game.i18n.localize("PF1.Size"), type: "size" }),
      new pf1.components.SourceInfo(-5, null, { name: game.i18n.localize("PF1.AbilityDex") }),
      new pf1.components.SourceInfo(-2, null, { name: game.i18n.localize("PF1.Vehicles.ACStoppedMotion") })
    );

    const save = this.attributes.savingThrows.save;
    save.total = save.base;
    getSourceInfo(this.parent.sourceInfo, `system.attributes.savingThrows.save.total`).positive.push(
      new pf1.components.SourceInfo(save.base, null, { name: game.i18n.localize("PF1.Base"), builtIn: true })
    );

    // Handle hardness
    const hardness = this.attributes.hardness;
    hardness.base = pf1.config.vehicleMaterials[this.material.base]?.hardness ?? 0;
    hardness.total = (hardness.base + hardness.bonus) * (this.material.magicallyHardened ? 2 : 1);
    getSourceInfo(this.parent.sourceInfo, "system.attributes.hardness.total").positive.push(
      new pf1.components.SourceInfo(hardness.base, null, { name: game.i18n.localize("PF1.Materials.Normal") }),
      new pf1.components.SourceInfo(hardness.bonus, null, { name: game.i18n.localize("PF1.Modifications") })
    );
    if (this.material.magicallyHardened) {
      getSourceInfo(this.parent.sourceInfo, "system.attributes.hardness.total").positive.push(
        new pf1.components.SourceInfo("x2", null, { name: game.i18n.localize("PF1.Vehicles.MagicallyHardened") })
      );
    }

    // Handle HP
    const hp = this.attributes.hp;

    hp.base = (pf1.config.vehicleMaterials[this.material.base]?.hp ?? 0) * this.squares;
    hp.max = (hp.base + hp.bonus) * (this.material.magicallyHardened ? 2 : 1);

    getSourceInfo(this.parent.sourceInfo, "system.attributes.hp.max").positive.push(
      new pf1.components.SourceInfo(hp.base, null, { name: game.i18n.localize("PF1.Materials.Normal") }),
      new pf1.components.SourceInfo(hp.bonus, null, { name: game.i18n.localize("PF1.Modifications") })
    );
    if (this.squares > 0 && this.material.magicallyHardened) {
      getSourceInfo(this.parent.sourceInfo, "system.attributes.hp.max").positive.push(
        new pf1.components.SourceInfo("x2", null, { name: game.i18n.localize("PF1.Vehicles.MagicallyHardened") })
      );
    }

    // Everything below this is needed for getRollData and ActorPF, but useless for the actor
    this.attributes.attack ??= { general: 0, shared: 0 };

    this._prepareDriverData();
  }

  _prepareDriverData() {
    // BUG: UUID based handling is bad and can cause documents to be prepared multiple times on world load
    /** @type {ActorPF|null} */
    const driver = this.driver.uuid ? fromUuidSync(this.driver.uuid) : null;
    if (!driver) return;

    let driverBonus = driver.getSkillInfo(this.driver.skill)?.mod;
    // Default to WIS mod if skill missing
    driverBonus ??= driver.system.abilities.wis.mod;

    this.driver.bonus = driverBonus;
  }

  prepareDerivedData() {
    // Prepare hp.value
    // TODO: Update live so changes can use .value
    const { hp } = this.attributes;
    hp.value = hp.max + hp.offset;
  }

  /** @inheritDoc */
  preparePostChanges() {
    this.prepareCMB();

    this._prepareOverlandSpeeds();
  }

  /**
   * @override
   */
  prepareCMB() {
    const size = this.traits.size.value,
      szCMBMod = Object.values(pf1.config.sizeSpecialMods)[size] ?? 0;
    this.attributes.cmb.size = szCMBMod;

    const driverBonus = this.driver.bonus ?? 0;
    this.attributes.cmb.total = szCMBMod + driverBonus;
  }

  /**
   * Calculate overland speeds.
   *
   * @internal
   */
  _prepareOverlandSpeeds() {
    this.details.currentSpeedOverland = pf1.utils.overlandSpeed(this.details.currentSpeed);
    this.details.maxSpeedOverland = pf1.utils.overlandSpeed(this.details.maxSpeed);
  }

  /** @inheritDoc */
  _prepareChanges(changes) {
    changes.push(
      // BAB
      new pf1.components.ItemChange({
        _id: "_bab", // HACK: Force ID to be special
        formula: "@attributes.bab.total",
        operator: "add",
        target: "~attackCore",
        type: "untypedPerm",
        flavor: game.i18n.localize("PF1.BAB"),
        builtIn: true,
      })
    );

    if (this.driver.uuid) {
      changes.push(
        new pf1.components.ItemChange({
          formula: "@driver.bonus",
          operator: "add",
          target: "cmb",
          type: "untyped",
          flavor: game.i18n.localize("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        }),
        new pf1.components.ItemChange({
          formula: "@driver.bonus",
          operator: "add",
          target: "ac",
          type: "untyped",
          flavor: game.i18n.localize("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        }),
        new pf1.components.ItemChange({
          formula: "@driver.bonus",
          operator: "add",
          target: "cmd",
          type: "untyped",
          flavor: game.i18n.localize("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        }),
        new pf1.components.ItemChange({
          formula: "floor(@driver.bonus / 2)",
          operator: "add",
          target: "vehicleSave",
          type: "untyped",
          flavor: game.i18n.localize("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        })
      );
    }
  }
}
