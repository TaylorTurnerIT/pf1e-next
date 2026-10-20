import { BaseActorModel } from "./abstract/base-actor-model.mjs";

/**
 * Vehicle actor data model
 *
 * @hideconstructor
 */
export class VehicleModel extends BaseActorModel {
  static metadata = Object.freeze({
    ...super.metadata,
    container: true,
  });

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
          bonus: new fields.NumberField({ integer: true, nullable: false, initial: 0 }),
          offset: new fields.NumberField({ integer: true, nullable: false, initial: 0 }),
          max: new fields.NumberField({ integer: true, nullable: false, initial: 0, persisted: false }),
          value: new fields.NumberField({ integer: true, required: false, initial: undefined }), // HACK: See Issue#4979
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
      currency: new fields.TypedObjectField(new fields.NumberField({ integer: true, min: 0 }), {
        validateKey: (key) => {
          if (!/^[a-z][a-z0-9]+$/i.test(key)) {
            throw new Error("Currency ID can only have alphanumeric symbols.");
          }
        },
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
   * @override
   * @hidden
   */
  static migrateData(source, ...args) {
    if (source.details) {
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
    }

    return super.migrateData(source, ...args);
  }

  /** @inheritDoc */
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
      value.total = value.bonus + value.base + sizeMod;

      if (key === "stopped") {
        value.total -= 7;
      }
    }

    // Handle CMD
    this.attributes.cmd = { base: 10 };
    const cmd = this.attributes.cmd;
    cmd.total = cmd.base + sizeModSpecial;
    cmd.stoppedTotal = cmd.total - 7;

    const save = this.attributes.savingThrows.save;
    save.total = save.base;

    // Handle hardness
    const hardness = this.attributes.hardness;
    hardness.base = pf1.config.vehicleMaterials[this.material.base]?.hardness ?? 0;
    hardness.total = (hardness.base + hardness.bonus) * (this.material.magicallyHardened ? 2 : 1);

    // Handle HP
    const hp = this.attributes.hp;

    hp.base = (pf1.config.vehicleMaterials[this.material.base]?.hp ?? 0) * this.squares;
    hp.max = (hp.base + hp.bonus) * (this.material.magicallyHardened ? 2 : 1);

    // Everything below this is needed for getRollData and ActorPF, but useless for the actor
    this.attributes.attack ??= { general: 0, shared: 0 };

    this._prepareDriverData();
  }

  /** @inheritDoc */
  _prepareDependentData() {
    for (const item of this.parent.items) {
      if (item.isPhysical) {
        item.system.adjustContained?.();
      }
    }
  }

  _prepareDriverData() {
    // BUG: UUID based handling is bad and can cause documents to be prepared multiple times on world load
    /** @type {pf1.documents.ActorPF | null} */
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
  _preparePostChanges() {
    this.prepareCMB();

    this._prepareOverlandSpeeds();
  }

  /** @inheritDoc */
  getChangeTargets(target, type, value) {
    const result = super.getChangeTargets(target, type, value);

    switch (target) {
      case "vehicleSave":
        result.push("system.attributes.savingThrows.save.total");
        break;
      case "ac":
        result.push("system.attributes.ac.normal.total", "system.attributes.ac.touch.total");
        break;
    }

    return result;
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
      new pf1.models.components.MetaChange({
        _id: "_bab", // HACK: Force ID to be special
        formula: "@attributes.bab.total",
        operator: "add",
        target: "~attackCore",
        type: "untypedPerm",
        flavor: _loc("PF1.BAB.Label"),
        builtIn: true,
      }),
    );

    if (this.driver.uuid) {
      changes.push(
        new pf1.models.components.MetaChange({
          formula: "@driver.bonus",
          operator: "add",
          target: "cmb",
          type: "untyped",
          flavor: _loc("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        }),
        new pf1.models.components.MetaChange({
          formula: "@driver.bonus",
          operator: "add",
          target: "ac",
          type: "untyped",
          flavor: _loc("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        }),
        new pf1.models.components.MetaChange({
          formula: "@driver.bonus",
          operator: "add",
          target: "cmd",
          type: "untyped",
          flavor: _loc("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        }),
        new pf1.models.components.MetaChange({
          formula: "floor(@driver.bonus / 2)",
          operator: "add",
          target: "vehicleSave",
          type: "untyped",
          flavor: _loc("PF1.Vehicles.DriverSkill"),
          builtIn: true,
        }),
      );
    }
  }

  /** @inheritDoc */
  getSourceDetails(path, sources) {
    switch (path) {
      case "system.attributes.hp.max": {
        const hp = this.attributes.hp;
        sources.push(
          new pf1.components.SourceInfo(hp.base, null, { name: _loc("PF1.Materials.Normal") }),
          new pf1.components.SourceInfo(hp.bonus, null, { name: _loc("PF1.Modifications") }),
        );
        if (this.squares > 0 && this.material.magicallyHardened) {
          sources.push(
            new pf1.components.SourceInfo("×2", null, { name: _loc("PF1.Vehicles.MagicallyHardened") }),
          );
        }
        break;
      }
      case "system.attributes.ac.normal.total":
      case "system.attributes.ac.touch.total":
      case "system.attributes.ac.stopped.total": {
        const sizeMod = pf1.config.sizeMods[this.traits.size.base];

        const parts = path.split(".").slice(1, -1); // Remove system prefix and .total postfix
        const key = parts.at(-1);
        const value = foundry.utils.getProperty(this, parts.join("."));

        sources.push(
          new pf1.components.SourceInfo(10, null, { name: _loc("PF1.ModifierType.base") }),
          new pf1.components.SourceInfo(sizeMod, null, { name: _loc("PF1.Size"), type: "size" }),
          new pf1.components.SourceInfo(value.bonus, null, { name: _loc("PF1.Modifications") }),
        );

        if (key === "stopped") {
          sources.push(
            new pf1.components.SourceInfo(-5, null, { name: _loc("PF1.AbilityScores.dex.Label") }),
            new pf1.components.SourceInfo(-2, null, { name: _loc("PF1.Vehicles.ACStoppedMotion") }),
          );
        }
        break;
      }
      // CMD
      case "system.attributes.cmd.total": {
        const sizeModSpecial = Object.values(pf1.config.sizeSpecialMods)[this.traits.size.value] ?? 0;

        sources.push(
          new pf1.components.SourceInfo(sizeModSpecial, null, { name: _loc("PF1.Size"), type: "size" }),
        );
        break;
      }
      case "system.attributes.cmd.stoppedTotal": {
        const sizeModSpecial = Object.values(pf1.config.sizeSpecialMods)[this.traits.size.value] ?? 0;

        sources.push(
          new pf1.components.SourceInfo(sizeModSpecial, null, { name: _loc("PF1.Size"), type: "size" }),
          new pf1.components.SourceInfo(-5, null, { name: _loc("PF1.AbilityScores.dex.Label") }),
          new pf1.components.SourceInfo(-2, null, { name: _loc("PF1.Vehicles.ACStoppedMotion") }),
        );
        break;
      }
      case "system.attributes.savingThrows.save.total": {
        const base = this.attributes.savingThrows.save.base;
        sources.push(
          new pf1.components.SourceInfo(base, null, {
            name: _loc("PF1.ModifierType.base"),
            builtIn: true,
          }),
        );
        break;
      }
      case "system.attributes.hardness.total": {
        const hardness = this.attributes.hardness;
        sources.push(
          new pf1.components.SourceInfo(hardness.base, null, { name: _loc("PF1.Materials.Normal") }),
          new pf1.components.SourceInfo(hardness.bonus, null, { name: _loc("PF1.Modifications") }),
        );
        if (this.material.magicallyHardened) {
          sources.push(
            new pf1.components.SourceInfo("×2", null, { name: _loc("PF1.Vehicles.MagicallyHardened") }),
          );
        }
        break;
      }
    }
  }

  /**
   * Roll a specific saving throw
   *
   * @example
   * ```js
   * await actor.system.rollSave("ref", { skipDialog: true, dice: "2d20kh", bonus: "4" });
   * ```
   *
   * @param {SaveId} saveId Identifier for saving throw type.
   * @param {pf1.documents.ActorRollOptions} [options={}] Roll options.
   * @returns {Promise<ReturnType<typeof pf1.dice.d20Roll>> | void>} Result of d20Roll or `void` if the roll was cancelled.
   */
  async rollSave(saveId, options = {}) {
    const actor = this.parent;
    if (!actor.isOwner) {
      return void ui.notifications.warn("PF1.Error.NoActorPermissionAlt", { format: { name: actor.name } });
    }

    const token = options.token ?? actor.token;
    // Add contextual notes
    const rollData = actor.getRollData();
    const genericNotes = await actor.getContextNotesParsed(`savingThrow.${saveId}`, { rollData });

    const parts = [];

    // Get base
    const base = this.attributes.savingThrows.save.base;
    if (base) parts.push(`${base}[${_loc("PF1.ModifierType.base")}]`);

    // Add changes
    const changes = actor.changes.filter((c) => ["vehicle", saveId].includes(c.target));

    // Get damage bonus
    const changeBonus = pf1.utils.changes
      .getHighestChanges(changes.filter((c) => c.operator !== "set"))
      .filter((c) => c.value)
      .map((c) => ({
        value: c.value,
        source: c.flavor,
      }));

    for (const c of changeBonus) {
      const label = pf1.utils.formula.safeFlair(c.source);
      parts.push(`${c.value}[${label}]`);
    }

    const notes = {
      genric: genericNotes,
      // Condition resistances
      conditions: [
        { text: pf1.registry.conditions.get("bleed").name },
        { text: _loc("PF1.AbilityScore.Damage") },
        { text: _loc("PF1.AbilityScore.Drain") },
      ],
    };

    const saveLabel = pf1.config.savingThrows[saveId]?.label;

    const rollOptions = {
      ...options,
      parts,
      rollData,
      flavor: _loc("PF1.SavingThrow.RollLabel", { save: saveLabel }),
      subject: { save: saveId },
      notes,
      speaker: ChatMessage.getSpeaker({ actor: this, token }),
    };

    if (pf1.utils.internal.callOldHook("pf1PreActorRollSave", "pf1.roll.save", true, this.parent, rollOptions, saveId) === false) return;
    if (Hooks.call("pf1.roll.save.configure", this.parent, saveId, rollOptions) === false) return;

    if (!rollOptions.skipDialog) {
      const formData = await pf1.dice.dialog.prompt({
        ...rollOptions,
        // Checking for null or undefined values but accepting 0
        isStatic: !!rollOptions.staticRoll || Number.isNumeric(rollOptions.staticRoll),
        rollTermFormula: rollOptions.dice,
      });

      if (formData === null) return;
      rollOptions.formData = formData;
    }

    const result = await pf1.dice.d20Roll(rollOptions);

    if (result) {
      pf1.utils.internal.callOldHook("pf1ActorRollSave", "pf1.roll.save", false, this.parent, result.message, saveId);
      Hooks.callAll("pf1.roll.save", this.parent, saveId, result);
    }

    return result;
  }

  /**
   * Show defenses in chat
   *
   * @param {object} [options={}] Additional options
   * @param {string | null} [options.messageMode]   The roll mode to use for the roll; defaults to the user's current preference.
   * @param {pf1.documents.TokenDocumentPF} [options.token] Relevant token if any.
   * @returns {Promise<pf1.documents.ChatMessagePF | void>} - Created message
   */
  async displayDefenseCard({ messageMode = null, token, ...deprecatedOptions } = {}) {
    const actor = this.parent;
    if (!actor.isOwner) throw new Error("Not owner");

    token ??= actor.token;

    // @deprecated
    if (deprecatedOptions.rollMode) {
      foundry.utils.logCompatibilityWarning("rollMode parameter is deprecated in favor of messageMode", {
        since: "PF1 vNEXT",
        until: "PF1 vNEXT+1",
      });
      messageMode ||= Roll._mapLegacyRollMode(deprecatedOptions.rollMode);
    }
    messageMode ||= game.settings.get("core", "messageMode");

    const rollData = actor.getRollData();

    // Add contextual AC, CMD and save notes
    const acNotes = await actor.getContextNotesParsed("ac", { rollData });
    const cmdNotes = await actor.getContextNotesParsed("cmd", { rollData });
    // BUG: No specific saving throw notes are included
    const saveNotes = await actor.getContextNotesParsed("allSavingThrows", { rollData });

    // Conditions
    const conditions = {
      bleed: pf1.registry.conditions.get("bleed").name,
      abilityDamage: _loc("PF1.AbilityScore.Damage"),
      abilityDrain: _loc("PF1.AbilityScore.Drain"),
    };

    // Create message
    const templateData = {
      actor,
      name: token?.name ?? actor.name,
      tokenUuid: token?.uuid ?? null,
      type: this.traits.type,
      ac: {
        normal: this.attributes.ac.normal.total,
        touch: this.attributes.ac.touch.total,
        stopped: this.attributes.ac.stopped.total,
        notes: acNotes,
      },
      cmd: {
        normal: this.attributes.cmd.total,
        stopped: this.attributes.cmd.stoppedTotal,
        notes: cmdNotes,
      },
      misc: {
        hardness: this.traits.hardness,
        conditions,
      },
      saves: {
        save: this.attributes.savingThrows.save.total,
        notes: saveNotes,
      },
    };

    const messageData = {
      content: await foundry.applications.handlebars.renderTemplate(
        "systems/pf1/templates/chat/defense-card-vehicle.hbs",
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

  /**
   * Get currency
   *
   * @category Inventory Management
   * @param {object} [options] - Additional options
   * @param {boolean} [options.inLowestDenomination=true] - Return result in lowest denomination (default copper). If false, returns standard currency (default gold) instead.
   * @throws {Error} - On invalid pool
   * @returns {number} - Total currency in category.
   */
  getCurrency({ inLowestDenomination = true } = {}) {
    const cc = pf1.config.currency;

    let total = 0;
    for (let [unit, value] of Object.entries(this.currency)) {
      value = Math.max(0, value || 0);
      if (value === 0) continue;
      total += value * (cc.rate[unit] || 1);
    }

    return inLowestDenomination ? total : total / cc.standardRate;
  }

  /* ----- Roll Data ----- */

  /** @inheritDoc */
  getRollData(options) {
    const result = super.getRollData(options);

    // Set size index
    result.size = Math.clamp(result.traits.size.value, 0, pf1.utils.Size.max);

    // Add range info
    result.range = { melee: 5, reach: 5 };

    // Wound Threshold isn't applicable
    result.attributes.woundThresholds = { level: 0 };

    // Traps don't have ACP
    result.attributes.acp = { attackPenalty: 0 };

    return result;
  }
}
