import { ActorSheetPF } from "./abstract/actor-sheet.mjs";

/**
 * Sheet for `vehicle` type actors.
 *
 * @hideconstructor
 */
export class VehicleSheetPF extends ActorSheetPF {
  static PRELOAD_TEMPLATES = ["systems/pf1/templates/actors/limited-sheet.hbs"];

  static SHEET_CONFIG = {
    label: "PF1.Sheet.Vehicle",
    types: ["vehicle"],
    makeDefault: true,
  };

  /**
   * Define default rendering options for the NPC sheet
   *
   * @hidden
   * @returns {object} The default rendering options
   */
  static DEFAULT_OPTIONS = {
    classes: ["vehicle"],
    window: {
      icon: "fa-solid fa-ship",
      controls: [
        {
          icon: "fa-solid fa-shield-heart",
          label: "PF1.Defenses",
          action: "defensesCard",
          ownership: "OBSERVER",
        },
      ],
    },
    position: {
      width: 800,
      height: 740,
    },
    tabs: [{ navSelector: "nav.tabs", contentSelector: "section.primary-body", initial: "summary", group: "primary" }],
    scrollY: [".tab.summary"],
    actions: {
      selectDriver: this._onSelectDriver,
      editDriver: this._onEditDriver,
      removeDriver: this._onRemoveDriver,

      rollDriverSkill: this._onRollDriverSkill,

      rollSave: this._onRollSave,
    },
  };

  static PARTS = {
    main: {
      root: true,
      template: "systems/pf1/templates/actors/vehicle-sheet.hbs",
      scrollable: [".inventory-body"],
    },
    header: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-header.hbs",
    },
    summary: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-summary.hbs",
      templates: ["systems/pf1/templates/actors/parts/actor-actions.hbs"],
      scrollable: [""],
    },
    cargo: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-cargo.hbs",
      templates: ["systems/pf1/templates/actors/parts/actor-inventory-contents.hbs"],
      scrollable: [".inventory-body"],
    },
    description: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-description.hbs",
    },
    notes: {
      template: "systems/pf1/templates/actors/vehicle/vehicle-notes.hbs",
    },
  };

  static TABS = {
    primary: {
      initial: "summary",
      tabs: [
        { id: "summary", label: "PF1.Summary" },
        { id: "inventory", label: "PF1.Vehicles.Cargo" },
        { id: "description", label: "PF1.Description" },
        { id: "notes", label: "PF1.Notes" },
      ],
    },
  };

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderParts(options) {
    if (this.actor.limited) {
      return {
        limited: {
          // TODO: Custom limited sheet
          template: "systems/pf1/templates/actors/limited-sheet.hbs",
        },
      };
    }

    return super._configureRenderParts(options);
  }

  /**
   * @override
   * @hidden
   * @category Foundry API
   */
  _configureRenderOptions(options) {
    if (this.actor.limited) {
      options.position ??= {};
      Object.assign(options.position, {
        width: 480,
        height: "auto",
      });
    }

    return super._configureRenderOptions(options);
  }

  /**
   * @override
   * @hidden
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    context.labels.currency = _loc(`PF1.Currency.Abbr.${this.itemValueDenomination}`);

    return context;
  }

  /**
   * @override
   * @hidden
   * @protected
   * @category Foundry API
   * @param {keyof typeof this.constructor.PARTS} partId
   * @param {Awaited<ReturnType<typeof this._prepareContext>>} context
   * @param {object} options
   * @returns {Promise<object>} - Part context
   */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);

    const actor = this.actor;
    const system = actor.system;

    // Enrich descriptions
    const enrichHTMLOptions = {
      secrets: actor.isOwner,
      rollData: context.rollData,
      relativeTo: actor,
      evaluate: false,
    };

    switch (partId) {
      case "header":
        context.space = pf1.config.vehicles.size[system.traits.size.base]?.space;
        context.vehicleSizes = Object.fromEntries(
          Object.entries(pf1.config.vehicles.size).map(([key, data]) => [key, data.label]),
        );
        break;
      case "summary":
        // Compute Driver data
        context.driver = this._computeDriverData(context.system.driver.uuid, context.system.driver.skill);
        context.driver.driverSkill = context.system.driver.skill;
        if (!context.driver.uuid) {
          const skills = pf1.utils.getSkills();

          const collator = pf1.utils.i18n.sortCollator;
          context.driver.skills = Object.entries(skills)
            .filter(([_, info]) => info.extra !== true)
            .map(([skid, { fullName }]) => ({ value: skid, label: fullName }))
            .sort((a, b) => collator.compare(a.label, b.label));

          // Add stub selected driver skill if it's missing from known skills
          if (context.driver.driverSkill && !(context.driver.driverSkill in skills)) {
            context.driver.skills.unshift({ value: context.driver.driverSkill, label: context.driver.driverSkill });
          }

          context.driver.skillBonus = 0;
        }

        this._prepareAttacks(context, options);
        break;
      case "cargo": {
        this._prepareInventory(context);

        for (const section of context.inventory) {
          section.interface.noEquip = true;
        }

        context.isLootSheet = true; // inventory includes unwanted data otherwise since this inherits from actor sheet handling

        const baseCurrency = system.getCurrency();
        context.hasCurrency = true; // Never fade currency field for this

        this._getCargoCapacity(context);

        this._addItemsValue(context, baseCurrency);

        context.labels.currency = _loc(`PF1.Currency.Abbr.${this.itemValueDenomination}`);
        break;
      }
      case "description": {
        const desc = context.system.details?.description;
        if (desc) {
          context.descriptionHTML = await CONFIG.ux.TextEditor.enrichHTML(desc, enrichHTMLOptions);
        }
        else {
          const noDesc = "<p class='placeholder'>" + _loc("PF1.NoDescription") + "</p>";
          context.descriptionHTML = noDesc;
        }
        break;
      }
      case "notes": {
        const notes = context.system.details?.notes;
        if (notes) {
          context.notesHTML = await CONFIG.ux.TextEditor.enrichHTML(notes, enrichHTMLOptions);
        }
        else {
          const noDesc = "<p class='placeholder'>" + _loc("PF1.NoNotes") + "</p>";
          context.notesHTML = noDesc;
        }
        break;
      }
    }

    return context;
  }

  get inCharacterGeneration() {
    return false;
  }

  /**
   * @override
   * @protected
   * @param {string} fullId - Target ID
   * @param {object} context - Context object to store data into
   * @throws {Error} - If provided ID is invalid.
   * @returns {Promise<void>}
   */
  async _getTooltipContext(fullId, context) {
    const actor = this.actor,
      system = actor.system;

    // Lazy roll data
    const lazy = {
      get rollData() {
        this._cache ??= actor.getRollData();
        return this._cache;
      },
    };

    const getNotes = async (context, all = true) => {
      const notes = await actor.getContextNotesParsed(context, { all, rollData: lazy.rollData });
      return notes.map((n) => n.text);
    };

    const details = [];
    const paths = [];
    const sources = [];
    let notes;

    const re = /^(?<id>[\w-]+)(?:\.(?<detail>.*))?$/.exec(fullId);
    const { id, detail } = re?.groups ?? {};

    switch (id) {
      case "hp":
        paths.push(
          { path: "@attributes.hp.max", value: lazy.rollData.attributes.hp.max },
          { path: "@attributes.hp.base", value: lazy.rollData.attributes.hp.base || 0 },
          { path: "@attributes.hp.value", value: lazy.rollData.attributes.hp.value },
          { path: "@attributes.hp.bonus", value: lazy.rollData.attributes.hp.bonus },
        );

        sources.push({ sources: actor.getSourceDetails("system.attributes.hp.max"), untyped: true });
        break;
      case "cmb":
        paths.push({
          path: "@attributes.cmb.total",
          value: system.attributes.cmb.total,
        });

        sources.push(
          {
            sources: [
              {
                name: _loc("PF1.Size"),
                value: Object.values(pf1.config.sizeSpecialMods)[system.traits.size.value],
              },
            ],
          },
          { sources: actor.getSourceDetails("system.attributes.attack.general") },
          { sources: actor.getSourceDetails("system.attributes.cmb.bonus") },
          { sources: actor.getSourceDetails("system.attributes.attack.shared") },
        );

        notes = [...(await getNotes("attack")), ...(await getNotes("melee")), ...(await getNotes("cmb"))];
        break;
      case "save":
        if (!system.attributes.savingThrows.save) return;

        paths.push(
          {
            path: "@attributes.savingThrows.save.total",
            value: lazy.rollData.attributes.savingThrows.save.total,
          },
          {
            path: "@attributes.savingThrows.save.base",
            value: lazy.rollData.attributes.savingThrows.save.base,
          },
        );

        sources.push({
          sources: actor.getSourceDetails("system.attributes.savingThrows.save.total"),
          untyped: true,
        });

        notes = await getNotes("savingThrows");
        break;
      case "cmd":
        paths.push({
          path: `@attributes.cmd.${detail}`,
          value: system.attributes.cmd[detail],
        });

        sources.push({
          sources: actor.getSourceDetails(`system.attributes.cmd.${detail}`),
        });

        notes = await getNotes("cmd");
        break;
      case "ac":
        if (!system.attributes.ac[detail]) return;

        paths.push(
          { path: "@attributes.ac.normal.total", value: lazy.rollData.attributes.ac.normal.total },
          { path: "@attributes.ac.touch.total", value: lazy.rollData.attributes.ac.touch.total },
        );
        if (lazy.rollData.traits.type === "sea") {
          paths.push({ path: "@attributes.ac.stopped.total", value: lazy.rollData.attributes.ac.stopped.total });
        }

        sources.push({
          sources: actor.getSourceDetails(`system.attributes.ac.${detail}.total`),
          untyped: true,
        });

        notes = await getNotes("ac");
        break;
      case "material":
        paths.push({ path: "@material.base", value: system.material.base });
        break;
      case "hardness":
        paths.push(
          { path: "@attributes.hardness.total", value: lazy.rollData.attributes.hardness.total },
          { path: "@attributes.hardness.base", value: system.attributes.hardness.base },
          { path: "@attributes.hardness.bonus", value: lazy.rollData.attributes.hardness.bonus },
        );

        sources.push({ sources: actor.getSourceDetails("system.attributes.hardness.total"), untyped: true });
        break;
      case "acceleration": {
        sources.push({ sources: actor.getSourceDetails("system.details.acceleration") });

        // Add base speed
        const speed = system.details.acceleration;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: "@details.acceleration", value: tD, unit: tU });
        break;
      }
      case "currentSpeed": {
        sources.push({ sources: actor.getSourceDetails("system.details.currentSpeed") });

        // Add current speed
        const speed = system.details.currentSpeed;
        const speedOverland = system.details.currentSpeedOverland;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: "@details.currentSpeed", value: tD, unit: tU });

        // Add overland speed
        const [oD] = pf1.utils.convertDistance(speedOverland.speed);
        const oU = isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi;
        paths.push({ path: "@details.currentSpeedOverland", value: oD, unit: oU });
        break;
      }
      case "maxSpeed": {
        sources.push({ sources: actor.getSourceDetails("system.details.maxSpeed") });

        // Add base speed
        const speed = system.details.maxSpeed;
        const speedOverland = system.details.maxSpeedOverland;
        const [tD] = pf1.utils.convertDistance(speed);

        const isMetricDist = pf1.settings.distance.metric;
        const tU = isMetricDist ? pf1.config.measureUnitsShort.m : pf1.config.measureUnitsShort.ft;
        paths.push({ path: "@details.maxSpeed", value: tD, unit: tU });

        // Add overland speed
        const [oD] = pf1.utils.convertDistance(speedOverland.speed);
        const oU = isMetricDist ? pf1.config.measureUnitsShort.km : pf1.config.measureUnitsShort.mi;
        paths.push({ path: "@details.maxSpeedOverland", value: oD, unit: oU });
        break;
      }
      default:
        return super._getTooltipContext(fullId, context);
    }

    context.details = details;
    context.paths = paths;
    context.sources = sources;
    context.notes = notes ?? [];
  }

  // --- ACTIONS ---

  /**
   * Select Driver
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onSelectDriver(event, target) {
    target.disable = true;

    try {
      const newDriver = await pf1.utils.dialog.getActor({
        // document: true,
        actors: game.actors.filter(
          (a) =>
            ["character", "npc"].includes(a.type)
            && a.testUserPermission(game.user, CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED),
        ),
        empty: false,
      });

      if (!newDriver) return;

      await this.actor.update({ "system.driver.uuid": newDriver.uuid });
    }
    finally {
      target.disable = false;
    }
  }

  /**
   * Edit Driver
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onEditDriver(event, target) {
    const actor = await fromUuid(target.dataset.actorUuid);
    actor.sheet.render(true);
  }

  /**
   * Remove Driver
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} _event
   * @param {HTMLElement} _target
   */
  static _onRemoveDriver(_event, _target) {
    // TODO: Confirm?
    this.actor.update({ "system.driver.uuid": "" });
  }

  /**
   * Roll Saving Throw
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} target
   */
  static async _onRollSave(event, target) {
    target.disabled = true;
    try {
      /** @type {SaveId} */
      const saveId = await foundry.applications.api.DialogV2.wait({
        id: "select-save-type-{id}",
        classes: ["pf1", "select-save-type"],
        window: {
          title: _loc("PF1.Dialog.VehicleSave.Title"),
          icon: "fa-solid fa-receipt",
        },
        content: `<p>${_loc("PF1.Dialog.VehicleSave.Message")}</p>`,
        buttons: [
          {
            label: _loc("PF1.SavingThrow.fort"),
            action: "fort",
          },
          {
            label: _loc("PF1.SavingThrow.ref"),
            action: "ref",
          },
        ],
      });

      if (!saveId) return;

      this.actor.rollSavingThrow(saveId, { token: this.activeToken });
    }
    finally {
      target.disabled = true;
    }
  }

  /**
   * Roll Driving Skill
   *
   * @private
   * @this {VehicleSheetPF}
   * @param {PointerEvent} event
   * @param {HTMLElement} _target
   * @returns {Promise<void>}
   */
  static async _onRollDriverSkill(event, _target) {
    event.preventDefault();

    /** @type {pf1.documents.ActorPF<pf1.models.actor.abstract.BaseCharacterModel>} */
    const driver = fromUuidSync(this.actor.system.driver.uuid);

    if (!driver) {
      return void ui.notifications.error("PF1.Vehicles.WarnNoDriver", { localize: true });
    }

    const skill = this.actor.system.driver.skill;

    if (skill) {
      return driver.rollSkill(skill, { token: this.activeToken, event });
    }
    else {
      return driver.system.rollAbility("wis", { token: this.activeToken, event });
    }
  }

  // --- Context Data Preparation ---

  /**
   * Prepare attacks
   *
   * @override
   * @private
   * @param {Awaited<ReturnType<typeof this._preparePartContext>>} context The rendering context
   * @param {object} _options
   */
  _prepareAttacks(context, _options) {
    const attacks = context.items.filter((i) => i.type === "attack");

    const attackSections = Object.values(pf1.config.sheetSections.combatlite)
      .map((data) => ({ ...data }))
      .sort((a, b) => a.sort - b.sort);

    for (const i of attacks) {
      const section = attackSections.find((section) => this._applySectionFilter(i, section));
      if (section) {
        section.items ??= [];
        section.items.push(i);
      }
      else {
        console.warn("Could not find a sheet section for", i.name);
      }
    }

    context.attacks = attackSections;
  }

  _getCargoCapacity(context) {
    let carriedWeight = 0;
    for (const category of context.inventory) {
      if (!category.items?.length) continue;
      for (const item of category.items) {
        carriedWeight += item.system.weight.total;
      }
    }

    carriedWeight = pf1.utils.convertWeight(carriedWeight);
    const weightLabel = pf1.utils.i18n.numberFormat(carriedWeight);

    context.encumbrance = {
      value: carriedWeight,
      carryLabel: pf1.settings.weight.metric
        ? _loc("PF1.CarryLabelKg", { kg: weightLabel })
        : _loc("PF1.Carry.Label", { lbs: weightLabel }),
    };
  }

  /** @type {CoinType} */
  get itemValueDenomination() {
    return pf1.config.currency.standard;
  }

  /**
   * @override
   * @hidden
   */
  _processFormData(event, form, formData) {
    formData = super._processFormData(event, form, formData);

    // Convert distances back to backend imperial format
    const convertibleKeys = ["currentSpeed", "maxSpeed", "acceleration"];
    for (const key of convertibleKeys) {
      const value = formData.system.details[key];
      if (Number.isFinite(value)) {
        formData.system.details[key] = pf1.utils.getStandardDistance(value)[0];
      }
    }

    return formData;
  }

  _computeDriverData(driverId, skillId) {
    if (!driverId || this.actor.pack) return {};

    /** @type {pf1.documents.ActorPF} */
    const driver = fromUuidSync(driverId);
    if (!driver) return {};

    const rollData = driver.getRollData();
    let driverBonus = driver.getSkillInfo(skillId)?.mod;
    driverBonus ??= rollData.abilities.wis.mod;

    const skills = {};
    for (const skillId of driver.allSkills) {
      const skill = driver.getSkillInfo(skillId);
      skills[skillId] = skill.fullName;
    }

    return {
      name: driver.name,
      img: driver.img,
      uuid: driver.uuid,
      skills: skills,
      skillBonus: driverBonus,
    };
  }

  /** @inheritDoc */
  _focusTabByItem(item) {
    const isPhysical = CONFIG.Item.dataModels[item.type].isPhysical ?? false;

    if (isPhysical) {
      this.changeTab("inventory", "primary");
    }
    else {
      this.changeTab("summary", "primary");
    }
  }

  /***
   * @override
   * @hidden
   * @category Foundry API
   */
  _onDropDocument(event, doc) {
    if (doc.documentName !== "Item") throw new Error(`Invalid drop document type: ${doc.documentName}`);

    if (!["attack", "spell"].includes(doc.type) && doc.system.isPhysical !== true) throw new Error(`Invalid drop Item type: ${doc.type}`);

    return super._onDropDocument(event, doc);
  }
}
